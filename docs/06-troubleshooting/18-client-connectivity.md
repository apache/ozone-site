---
sidebar_label: Client connectivity
---

# Troubleshooting client connectivity

Use this page when **Ozone clients cannot connect to Datanodes** for data transfer, even though metadata operations through the Ozone Manager still work.

It also covers two Kubernetes DNS problems that break connections between Ozone services. Each problem below has its own cause and its own setting, and the settings are configured independently of each other.

## Clients cannot reach the Datanode IP

### When this applies

- **Kubernetes** — Datanode pods were restarted; data reads or writes fail, or pipelines misbehave after restarts.
- **Port-forward or remote clients** — You reach OM or S3 from outside the cluster network; metadata works but client-to-Datanode data traffic fails.
- **Multi-homed servers** — Datanodes have more than one network; clients cannot reach the Datanode **IP** SCM registered.

### Symptoms

- **Metadata operations succeed** (for example `ozone sh key info`, listing keys, or S3 object metadata), but **data operations fail** (reads, writes, or other client-to-Datanode traffic).
- Logs mention `UNAVAILABLE`, `Connection refused`, or a Datanode **IP** that is not reachable from the client host.
- After Kubernetes pod restarts, write throughput drops or never recovers.

### Cause

With the default (`hdds.datanode.use.datanode.hostname=false`), the client opens gRPC to the **IP address stored in SCM** for each Datanode. That value is used directly; the client does not look it up in DNS again at connect time. If the IP is stale or not routable from your client, data operations fail even when hostnames would work.

### Fix

**Step 1.** Add this to **Ozone clients** and **every Datanode** (`ozone-site.xml`):

```xml
<property>
  <name>hdds.datanode.use.datanode.hostname</name>
  <value>true</value>
</property>
```

The client then connects using the **hostname** from SCM, and the JVM resolves that name when opening the channel.

**Step 2.** Ensure Datanode **hostnames** resolve on the network where data is read and written:

- **Kubernetes:** use stable pod DNS (StatefulSet with a headless Service).
- **Multi-homed:** set `hdds.datanode.hostname` to the storage FQDN if needed. Make sure DNS or `/etc/hosts` on clients resolves that name on the **data** network.

**Step 3.** Restart clients and Datanodes (or roll pods) so the new setting is loaded.

:::note Ozone version
For **reads**, this setting is fully honored from **Ozone 2.1** onward. On older releases, run read workloads inside the cluster network or upgrade. See [HDDS-13124](https://issues.apache.org/jira/browse/HDDS-13124).
:::

### Verify

Run from the **same host and network** as your application:

```bash
ozone sh key info <volume>/<bucket>/test.txt
ozone sh key cat <volume>/<bucket>/test.txt
```

The first command checks metadata (OM). The second checks data read (Datanode). On Kubernetes, repeat after restarting a Datanode pod.

## SCM or OM cannot resolve its own address at startup

### When this applies

- **SCM HA or OM HA on Kubernetes**, where `ozone.scm.address.*` or `ozone.om.address.*` are configured as `[pod_name].[service_name]` names.
- **Initial launch of a pod**, when `[pod_name].[service_name]` is not resolvable yet because of the probe.

### Symptoms

- OM fails to start, logging `Configuration has no ozone.om.address address that matches local node's address.`
- SCM or OM logs `Address for OM <nodeId> : <address> couldn't be resolved. Proceeding with unresolved host to create Ratis ring.` (`Address for SCM ...` on SCM).
- The startup log never reaches `Found matching OM address` or `Found matching SCM address`.

### Cause

By default a configured node counts as the local node only if its address both resolves and resolves to a local interface. While the pod's own FQDN is still unpublished, none of the configured addresses match, so the service does not recognize itself and treats every node in the service ID as a peer.

### Fix

Add this to **SCM** and **OM** (`ozone-site.xml`):

```xml
<property>
  <name>ozone.network.flexible.fqdn.resolution.enabled</name>
  <value>true</value>
</property>
```

The service then compares the first label of each configured address against its own host name, so identifying itself no longer requires DNS. The default is `false`.

This comparison only matches where the local host name is the short name, as it is inside a pod or a container. On a host whose own host name is fully qualified, the first label of the configured address never equals it and the setting has no effect.

### Verify

Each service logs one matching-address line at startup:

```bash
kubectl logs om-0 | grep "Found matching OM address"
kubectl logs scm-0 | grep "Found matching SCM address"
```

If that line is missing, the pod did not identify itself and the setting is not in effect there. Note that `Address for OM <nodeId> : <address> couldn't be resolved.` is still logged once per peer with the setting enabled, so it does not indicate a failure on its own.

## Services keep connecting to a recreated pod's old IP

### When this applies

- **Kubernetes**, or any environment where a peer keeps its DNS name but gets a new IP, such as after a pod is deleted and recreated.
- Any long-running Ozone service that outlives the peer it talks to: **SCM**, **OM**, **Datanode**, **S3 Gateway**, or **Recon**.

### Symptoms

- A peer pod was recreated, and calls to it keep failing with `Connection refused` or `No route to host` against an IP that is no longer assigned to any pod.
- `kubectl get pod -o wide` shows the new IP, but the calling service's logs still show the old one.

### Cause

The JVM caches successful name lookups. Ozone leaves that cache at the JVM default unless told otherwise, so a running process can keep a peer's old IP until that cache entry expires. If the stale address outlives the cache, the cause is the long-lived RPC proxy described below rather than the cache itself.

### Fix

Add this to **SCM**, **OM**, every **Datanode**, **S3 Gateway**, and **Recon** (`ozone-site.xml`):

```xml
<property>
  <name>ozone.network.jvm.address.cache.enabled</name>
  <value>false</value>
</property>
```

This sets the JVM `networkaddress.cache.ttl` and `networkaddress.cache.negative.ttl` to `0`, so later lookups resolve to the new IP and a lookup that failed while the peer was still starting is not remembered. The default is `true`, which keeps the cache. Each of those services reads the setting as it starts, so it has to be present in the `ozone-site.xml` that service loads.

This setting only affects future name lookups. A long-lived RPC proxy keeps the address it resolved at process start, so clearing the DNS cache alone does not move it. For that, see `ozone.client.failover.resolve-needed` in the [configuration appendix](../administrator-guide/configuration/appendix) and [Client Failover](../administrator-guide/configuration/high-availability/client-failover).

### Verify

A service that loaded the setting logs the change once at startup:

```bash
kubectl logs scm-0 | grep "Disabling JVM DNS cache"
```

To confirm end to end, delete a peer pod and check that the caller reaches the replacement.

## Still stuck?

- From the client host, check that the Datanode hostname shown in SCM or Recon resolves (`getent hosts <hostname>`).
- **Multi-homed only:** if SCM shows the wrong IP, review `hdds.datanode.dns.interface` in the [configuration appendix](../administrator-guide/configuration/appendix).
- If **OM or SCM** RPC fails (not Datanode data ports), that is a separate issue. See [Client Failover](../administrator-guide/configuration/high-availability/client-failover).

## See also

- [Troubleshooting connectivity issues](./connectivity) — OM, SCM, Recon, and Datanode connection failures
- [HDDS-5916](https://issues.apache.org/jira/browse/HDDS-5916) — Kubernetes pipeline issues after pod IP changes
- [HDDS-13124](https://issues.apache.org/jira/browse/HDDS-13124) — read path and hostname configuration
