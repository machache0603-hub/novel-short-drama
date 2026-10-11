package contract

import "strings"

const (
	nodeHeader   = "[任务指令](仅对本任务生效)"
	promptHeader = "[本任务提示词]"
	MemoryHeader = "[共享记忆池]"
)

// BuildInstruction 统一组装任务级指令、提示词和共享记忆，不混入其他任务的指令。
func BuildInstruction(instructions, prompt, memory string, references ...string) string {
	result := prompt
	if instructions != "" {
		result = nodeHeader + "\n" + instructions + "\n\n" + promptHeader + "\n" + prompt
	}
	if memory != "" {
		result += "\n\n" + memory
	}
	for _, reference := range references {
		if reference != "" {
			if result != "" {
				result += "\n\n"
			}
			result += reference
		}
	}
	return result
}

// SplitInstruction 供内置模拟模型解析同一套提示词标记。
func SplitInstruction(instruction string) (instructions, prompt string) {
	prompt = instruction
	if strings.HasPrefix(instruction, nodeHeader) {
		rest := strings.TrimPrefix(instruction, nodeHeader+"\n")
		if parts := strings.SplitN(rest, "\n\n"+promptHeader+"\n", 2); len(parts) == 2 {
			instructions, prompt = parts[0], parts[1]
		} else {
			prompt = rest
		}
	}
	if i := strings.Index(prompt, "\n\n"+MemoryHeader); i >= 0 {
		prompt = prompt[:i]
	}
	return instructions, prompt
}
