//go:build !linux

package hoststats

import "fmt"

func readCPU() (cpuTimes, error) { return cpuTimes{}, fmt.Errorf("unsupported OS") }
func readSystem() Snapshot {
	return Snapshot{Disks: []Disk{}, Warnings: []string{"当前系统不支持主机指标采集，仅显示后端运行指标（服务器监控支持 Linux）"}}
}
