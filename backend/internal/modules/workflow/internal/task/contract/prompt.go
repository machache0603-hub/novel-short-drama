package contract

import "strings"

const (
	nodeHeader   = "[任务指令](仅对本任务生效)"
	promptHeader = "[本任务提示词]"
)

// BuildInstruction 统一组装任务级指令、提示词和参考资料，不混入其他任务的指令。
func BuildInstruction(instructions, prompt string, references ...string) string {
	result := prompt
	if instructions != "" {
		result = nodeHeader + "\n" + instructions + "\n\n" + promptHeader + "\n" + prompt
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
	return instructions, prompt
}
