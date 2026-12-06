package dev.vpsgui;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

/**
 * The typed answers. Fields are public and named as the agent sends them; anything the agent adds
 * later is ignored rather than failing the call. A value the agent cannot determine is null.
 */
public final class Models {
    private Models() {}

    /** GET /agent/info. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class AgentInfo {
        /** Agent version. */
        public String version;
        /** Whether /terminal/exec is enabled. */
        public boolean shellEnabled;
        /** Directories the file endpoints may touch. */
        public List<String> fileRoots;
        /** Operating system the agent runs on. */
        public String platform;
        /** Features this agent build does not implement. */
        public List<String> unimplementedFeatures;
    }

    /** One reading of the host, from /proc. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Telemetry {
        /** When it was read. */
        public String timestamp;
        /** CPU use, percent. */
        public double cpuPercent;
        /** Memory use, percent. */
        public double ramPercent;
        /** Swap use, percent. */
        public double swapPercent;
        /** Root disk use, percent. */
        public double diskPercent;
        /** Network in, kbit/s. */
        public double netRxKbps;
        /** Network out, kbit/s. */
        public double netTxKbps;
        /** CPU time waiting on I/O, percent. */
        public double iowaitPercent;
        /** Temperature, or null when the host has no sensor. */
        public Double tempC;
        /** Power draw, or null when the host reports none. */
        public Double powerWatts;
        /** CPU cores. */
        public int cpuCores;
        /** CPU model. */
        public String cpuModel;
        /** Memory total. */
        public long memoryTotalBytes;
        /** Memory used. */
        public long memoryUsedBytes;
        /** Memory free. */
        public long memoryFreeBytes;
        /** Swap total. */
        public long swapTotalBytes;
        /** Root disk total. */
        public long diskTotalBytes;
        /** Root disk used. */
        public long diskUsedBytes;
        /** 1, 5 and 15 minute load averages. */
        public List<Double> loadAverage;
        /** Seconds since boot. */
        public double uptimeSeconds;
        /** Operating system name. */
        public String osName;
    }

    /** One row of the process list. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ProcessInfo {
        /** Process id. */
        public int pid;
        /** Owner. */
        public String user;
        /** CPU use, or null where the platform reports none. */
        public Double cpuPercent;
        /** Memory use, percent. */
        public double memoryPercent;
        /** Resident memory, MB. */
        public double memoryMb;
        /** Command line. */
        public String command;
        /** Thread count, or null. */
        public Integer threads;
        /** Process state. */
        public String state;
    }

    /** One Docker container. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Container {
        /** Container id. */
        public String id;
        /** Container name. */
        public String name;
        /** Image it runs. */
        public String image;
        /** running, exited... */
        public String state;
        /** Docker's status line. */
        public String status;
        /** CPU use, percent. */
        public double cpuPercent;
        /** Memory use, MB. */
        public double memoryUsageMb;
        /** Creation time, or null. */
        public String created;
    }

    /** One Docker image. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Image {
        /** Image id. */
        public String id;
        /** Repository. */
        public String repository;
        /** Tag. */
        public String tag;
        /** Size as Docker prints it. */
        public String size;
        /** Size, MB. */
        public double sizeMb;
        /** Digest, or null. */
        public String digest;
        /** Creation time, or null. */
        public String created;
    }

    /** One directory entry. {@code readable} is false when the credential deny list blocks it. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class FileItem {
        /** File name. */
        public String name;
        /** Full path. */
        public String path;
        /** file, directory or symlink. */
        @JsonProperty("type")
        public String kind;
        /** True for a directory. */
        public boolean isDirectory;
        /** Size in bytes. */
        public long sizeBytes;
        /** Permission string. */
        public String permissions;
        /** Owner. */
        public String owner;
        /** Group. */
        public String group;
        /** Last modified, or null. */
        public String modifiedAt;
        /** False when the agent refuses to serve it. */
        public boolean readable;
    }

    /**
     * A file's contents. {@code truncated} means it exceeded the read cap: writing it back would
     * cut the original short.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class FileContent {
        /** Path. */
        public String path;
        /** Contents. */
        public String content;
        /** True when cut at the read cap. */
        public boolean truncated;
        /** Real size. */
        public long sizeBytes;
        /** Whether it may be written back. */
        public boolean editable;
    }

    /** The outcome of something the agent ran. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class CommandResult {
        /** Whether it succeeded. */
        public boolean success;
        /** Captured output. */
        public String output;
        /** The command, for exec. */
        public String command;
    }

    /** The outcome of a change to files, secrets or backups. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class MutationResult {
        /** Whether it succeeded. */
        public boolean success;
        /** Path affected, when there is one. */
        public String path;
        /** Error, when it failed. */
        public String error;
    }

    /** A dashboard account. Roles: owner, admin, devops, developer, viewer. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Account {
        /** Account id. */
        public String id;
        /** User name. */
        public String username;
        /** Role. */
        public String role;
    }
}
