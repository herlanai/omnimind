package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type ModelChoice struct {
	Model  string `json:"model,omitempty"`
	Effort string `json:"effort,omitempty"`
}

var modelID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,127}$`)

func (c ModelChoice) validate() error {
	if c.Model != "" && !modelID.MatchString(c.Model) {
		return errors.New("模型 ID 格式无效")
	}
	switch c.Effort {
	case "", "low", "medium", "high":
		return nil
	default:
		return errors.New("不支持的推理强度")
	}
}

type modelOption struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Efforts []string `json:"efforts,omitempty"`
}
type modelCatalog struct {
	Models  []modelOption `json:"models"`
	Efforts []string      `json:"efforts,omitempty"`
}

func codexCatalog() modelCatalog {
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		user, _ := os.UserHomeDir()
		home = filepath.Join(user, ".codex")
	}
	var cache struct {
		Models []struct {
			Slug       string
			Display    string `json:"display_name"`
			Visibility string
			Levels     []struct{ Effort string } `json:"supported_reasoning_levels"`
		}
	}
	result := modelCatalog{Models: []modelOption{}, Efforts: []string{"low", "medium", "high"}}
	data, err := os.ReadFile(filepath.Join(home, "models_cache.json"))
	if err != nil || json.Unmarshal(data, &cache) != nil {
		return result
	}
	for _, m := range cache.Models {
		if m.Visibility != "list" || !modelID.MatchString(m.Slug) {
			continue
		}
		option := modelOption{ID: m.Slug, Name: m.Display}
		for _, level := range m.Levels {
			option.Efforts = append(option.Efforts, level.Effort)
		}
		result.Models = append(result.Models, option)
	}
	return result
}

var supportedModels = regexp.MustCompile(`Currently supported:\s*\(([^)]+)\)`)

func listModels(ctx context.Context, in struct {
	Agent string `json:"agent"`
}) (modelCatalog, error) {
	result := modelCatalog{Models: []modelOption{}}
	switch in.Agent {
	case "codex":
		return codexCatalog(), nil
	case "claude", "codebuddy", "pi":
	default:
		return result, errors.New("未知智能体")
	}
	paths := agentPaths()
	binary := locateAgent(in.Agent, paths)
	if binary == "" {
		return result, errors.New("未找到 CLI")
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	out, err := agentCommand(ctx, binary, os.TempDir(), paths, "--help").Output()
	if err != nil {
		return result, errors.New("无法读取 CLI 模型选项")
	}
	help := string(out)
	if strings.Contains(help, "--effort ") || in.Agent == "pi" && strings.Contains(help, "--thinking ") {
		result.Efforts = []string{"low", "medium", "high"}
	}
	var ids []string
	if in.Agent == "claude" {
		ids = []string{"sonnet", "opus", "haiku"}
	}
	if in.Agent == "codebuddy" {
		if match := supportedModels.FindStringSubmatch(help); match != nil {
			ids = strings.Split(match[1], ",")
		}
	}
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if modelID.MatchString(id) {
			result.Models = append(result.Models, modelOption{ID: id, Name: id, Efforts: result.Efforts})
		}
	}
	return result, nil
}
