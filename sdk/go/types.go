package vpsgui

// AgentInfo is GET /agent/info.
type AgentInfo struct {
	Version               string   `json:"version"`
	ShellEnabled          bool     `json:"shellEnabled"`
	FileRoots             []string `json:"fileRoots"`
	Platform              string   `json:"platform"`
	UnimplementedFeatures []string `json:"unimplementedFeatures"`
	IPInfoConfigured      bool     `json:"ipinfoConfigured,omitempty"`
}

// Telemetry is one reading of the host, from /proc.
type Telemetry struct {
	Timestamp        string    `json:"timestamp"`
	CPUPercent       float64   `json:"cpuPercent"`
	RAMPercent       float64   `json:"ramPercent"`
	SwapPercent      float64   `json:"swapPercent"`
	DiskPercent      float64   `json:"diskPercent"`
	NetRxKbps        float64   `json:"netRxKbps"`
	NetTxKbps        float64   `json:"netTxKbps"`
	IOWaitPercent    float64   `json:"iowaitPercent"`
	TempC            *float64  `json:"tempC"`
	PowerWatts       *float64  `json:"powerWatts"`
	CPUCores         int       `json:"cpuCores"`
	CPUModel         string    `json:"cpuModel"`
	MemoryTotalBytes int64     `json:"memoryTotalBytes"`
	MemoryUsedBytes  int64     `json:"memoryUsedBytes"`
	MemoryFreeBytes  int64     `json:"memoryFreeBytes"`
	SwapTotalBytes   int64     `json:"swapTotalBytes"`
	DiskTotalBytes   int64     `json:"diskTotalBytes"`
	DiskUsedBytes    int64     `json:"diskUsedBytes"`
	LoadAverage      []float64 `json:"loadAverage"`
	UptimeSeconds    float64   `json:"uptimeSeconds"`
	OSName           string    `json:"osName"`
}

// Process is one row of the process list. CPUPercent is nil where the platform reports none.
type Process struct {
	PID           int      `json:"pid"`
	User          string   `json:"user"`
	CPUPercent    *float64 `json:"cpuPercent"`
	MemoryPercent float64  `json:"memoryPercent"`
	MemoryMB      float64  `json:"memoryMb"`
	Command       string   `json:"command"`
	Threads       *int     `json:"threads"`
	State         string   `json:"state"`
}

// Container is one Docker container.
type Container struct {
	ID            string  `json:"id"`
	Name          string  `json:"name"`
	Image         string  `json:"image"`
	State         string  `json:"state"`
	Status        string  `json:"status"`
	Ports         []Port  `json:"ports"`
	CPUPercent    float64 `json:"cpuPercent"`
	MemoryUsageMB float64 `json:"memoryUsageMb"`
	Created       *string `json:"created"`
}

// Port is one published container port.
type Port struct {
	PublicPort  int    `json:"publicPort"`
	PrivatePort int    `json:"privatePort"`
	Type        string `json:"type"`
}

// Image is one Docker image.
type Image struct {
	ID         string  `json:"id"`
	Repository string  `json:"repository"`
	Tag        string  `json:"tag"`
	Size       string  `json:"size"`
	SizeMB     float64 `json:"sizeMb"`
	Digest     *string `json:"digest"`
	Created    *string `json:"created"`
}

// FileItem is one directory entry. Readable is false when the agent's credential deny list blocks it.
type FileItem struct {
	Name        string  `json:"name"`
	Path        string  `json:"path"`
	Type        string  `json:"type"`
	IsDirectory bool    `json:"isDirectory"`
	Size        int64   `json:"size"`
	SizeBytes   int64   `json:"sizeBytes"`
	Permissions string  `json:"permissions"`
	Owner       string  `json:"owner"`
	Group       string  `json:"group"`
	Extension   string  `json:"extension,omitempty"`
	ModifiedAt  *string `json:"modifiedAt"`
	Readable    bool    `json:"readable"`
}

// FileContent is a file's contents. Truncated means it was larger than the agent's read cap, and
// writing it back would cut the original short.
type FileContent struct {
	Path      string `json:"path"`
	Content   string `json:"content"`
	Truncated bool   `json:"truncated"`
	SizeBytes int64  `json:"sizeBytes"`
	Editable  bool   `json:"editable"`
}

// CommandResult is the outcome of something the agent ran.
type CommandResult struct {
	Success bool   `json:"success"`
	Output  string `json:"output"`
	Action  string `json:"action,omitempty"`
	Command string `json:"command,omitempty"`
}

// MutationResult is the outcome of a change to files, secrets or backups.
type MutationResult struct {
	Success bool   `json:"success"`
	Path    string `json:"path,omitempty"`
	Error   string `json:"error,omitempty"`
	Name    string `json:"name,omitempty"`
}

// Account is a dashboard account. Roles: owner, admin, devops, developer, viewer.
type Account struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
}
