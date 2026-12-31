---
sidebar_label: Short-Circuit Local Reads
---

# Short-Circuit Local Read

By default, client reads data over gRPC from the Datanode. When the client asks the Datanode to read a file, the Datanode reads that file off of the disk and sends the data to the client over a gRPC connection.

This short-circuit local read feature will bypass the Datanode, allowing the client to read the file from local disk directly when the client is co-located with the data on the same server.

Short-circuit local read can provide a substantial performance boost to many applications by removing the overhead of network communication.
  
## Prerequisite

Short-circuit local reads make use of a UNIX domain socket. This is a special path in the filesystem that allows the client and the Datanodes to communicate.

The Hadoop native library `libhadoop.so` provides support to for Unix domain sockets. Please refer to Hadoop's [Native Libraries Guide](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-common/NativeLibraries.html) for details.

The Hadoop version used in Ozone is defined by `hadoop.version` in pom.xml. Before enabling short-circuit local reads, find the `libhadoop.so` from the release package of the corresponding Hadoop version, put it under one of the directories specified by Java `java.library.path` property. The default value of `java.library.path` depends on the OS and Java version. For example, on Linux with OpenJDK 8 it is `/usr/java/packages/lib/amd64:/usr/lib64:/lib64:/lib:/usr/lib`.

The `ozone checknative` command can be used to detect whether `libhadoop.so` can be found and loaded successfully by Ozone service.

## Configuration

Short-circuit local reads need to be configured on both the Datanode and the client. By default, it is disabled.

```XML
<property>
   <name>ozone.client.read.short-circuit</name>
   <value>false</value>
   <description>Disable or enable the short-circuit local read feature.</description>
</property>
```

It makes use of a UNIX domain socket, a special path in the filesystem. You will need to set a path to this socket.

```XML
<property>
   <name>ozone.domain.socket.path</name>
   <value></value>
   <description> This is a path to a UNIX domain socket that will be used for 
      communication between the Datanode and local Ozone clients. 
      If the string "_PORT" is present in this path, it will be replaced by the container IPC (gRPC) port of the Datanode.
   </description>
</property>
```

The Datanode needs to be able to create this path. On the other hand, it should not be possible for any user except the user who launches Ozone service or root to create this path. For this reason, paths under `/var/run` or `/var/lib` are often used.

If you configure the `ozone.domain.socket.path` to some value, for example `/dir1/dir2/ozone_dn_socket`, please make sure that both `dir1` and `dir2` are existing directories, but the file `ozone_dn_socket` does not exist under `dir2`. `ozone_dn_socket` will be created by Ozone Datanode later during its startup.

### Configuration Reference

The following properties configure short-circuit local reads. Set them in `ozone-site.xml`.

| Property | Default | Where | Description |
| --- | --- | --- | --- |
| `ozone.client.read.short-circuit` | `false` | Datanode and client | Turns the feature on or off. |
| `ozone.domain.socket.path` | (empty) | Datanode and client | Sets the path of the UNIX domain socket that will be used for communication between the Datanode and local Ozone clients. If the string `_PORT` is present in this path, it will be replaced with the Datanode container IPC (gRPC) port. Required when the feature is on. This is a mandatory configuration for short-circuit local reads setup. |
| `ozone.client.read.short-circuit.buffer.size` | `128KB` | Datanode and client | Buffer size for reading and writing on the domain socket. |
| `ozone.client.read.short-circuit.disable.interval` | `600` (seconds) | Client | How long the short-circuit read stays disabled after an unexpected domain socket I/O error. |
| `ozone.client.read.short-circuit.streams.cache.size` | `256` | Client | Maximum number of local block replicas a client caches, including block metadata and the open file descriptor. Reopening a cached block does not send `GetBlock` to the Datanode. Set to `0` to disable the cache. Used only when short-circuit read is enabled. |
| `ozone.client.read.short-circuit.streams.cache.expiry` | `5m` | Client | How long a cached local block replica is kept. Set to `0` to disable the cache. Used only when short-circuit read is enabled. |
| `ozone.client.read.timeout` | `30s` | Datanode and client | Read timeout for gRPC reads on clients in general, not only short-circuit reads. Also used by the short-circuit client. |
| `ozone.client.write.timeout` | `30s` | Datanode and client | Write timeout for the short-circuit client. |
| `hdds.datanode.read.chunk.threads.per.volume` | `10` | Datanode | Sets the size of the Datanode gRPC read thread pool per volume. Also sets the maximum number of concurrent domain socket connections: this value × number of data volumes × 5. |

### Example Configuration

To enable short-circuit read, here is an example configuration.

```XML
<property>
   <name>ozone.client.read.short-circuit</name>
   <value>true</value>
</property>
<property>
   <name>ozone.domain.socket.path</name>
   <value>/var/run/ozone_dn_socket</value>
</property>
```

### Security Consideration

To ensure data security and integrity, Ozone will follow the same rules as Hadoop to check permission on the `ozone.domain.socket.path` path as documented in [Socket Path Security](https://wiki.apache.org/hadoop/SocketPathSecurity). It will fail the `ozone.domain.socket.path` verification and disable the feature if the filesystem permissions of the specified path are inadequate. The verification failure message carries detail instruction about how to fix the problem. Following is an example:

:::note
The path component: `/etc/hadoop` in `/etc/hadoop/ozone_dn_socket` has permissions 0777 uid 0 and gid 0. It is not protected because it is world-writable. This might help: `chmod o-w /etc/hadoop`. For more information: https://wiki.apache.org/hadoop/SocketPathSecurity
:::

To understand the design of this feature, see the [Short-Circuit Local Read design document](../../../system-internals/features/short-circuit-local-reads).
