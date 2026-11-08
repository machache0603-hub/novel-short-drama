package app

import (
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
)

func browserPromptText(instructions, prompt, referenceText, input string) string {
	text := strings.TrimSpace(contract.BuildInstruction(instructions, prompt, referenceText))
	if strings.TrimSpace(input) != "" {
		if text != "" {
			text += "\n\n"
		}
		text += input
	}
	return text
}

func browserPromptParts(req contract.RequestDTO) []domain.BrowserPromptPart {
	native := req.BrowserPrompt
	if native == nil {
		return nil // Old jobs must never infer references from literal labels.
	}
	text := browserPromptText(native.Instructions, native.Prompt, req.ReferenceText, native.Input)
	parts := []domain.BrowserPromptPart{}
	for text != "" {
		first, marker := len(text), ""
		for candidate := range native.Assets {
			if i := strings.Index(text, candidate); i >= 0 && i < first {
				first, marker = i, candidate
			}
		}
		if first > 0 {
			parts = append(parts, domain.BrowserPromptPart{Text: text[:first]})
		}
		if marker == "" {
			break
		}
		parts = append(parts, domain.BrowserPromptPart{AssetID: native.Assets[marker]})
		text = text[first+len(marker):]
	}
	return parts
}
