package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	ark "github.com/herlanai/omnix/pkg/imagegen/provider_ark"
	deepseek "github.com/herlanai/omnix/pkg/llm/provider_deepseek"
)

type ModelChoice struct {
	Model  string `json:"model,omitempty"`
	Effort string `json:"effort,omitempty"`
}

type aiParameters struct {
	ModelChoice
	BaseURL       string `json:"baseURL"`
	ImageModel    string `json:"imageModel"`
	ImageEndpoint string `json:"imageEndpoint"`
}

// Only aiSettings is returned over the bridge. Keys never enter workspace data.
type aiSettings struct {
	aiParameters
	KeySource      string `json:"keySource"`
	ImageKeySource string `json:"imageKeySource"`
	Warning        string `json:"warning,omitempty"`
}

type aiConfig struct {
	aiParameters
	APIKey   string `json:"apiKey,omitempty"`
	ImageKey string `json:"imageKey,omitempty"`
}

type configureAI struct {
	aiConfig
	ClearKey      bool `json:"clearKey"`
	ClearImageKey bool `json:"clearImageKey"`
}

var defaults = aiParameters{
	ModelChoice:   ModelChoice{Model: "deepseek-flash"},
	BaseURL:       deepseek.DefaultBaseURL,
	ImageModel:    ark.DefaultModel,
	ImageEndpoint: ark.DefaultEndpoint,
}

var modelID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,127}$`)

func validEndpoint(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 1024 || u.Hostname() == "" || u.User != nil || strings.ContainsAny(raw, "?#") {
		return false
	}
	return u.Scheme == "https" || u.Scheme == "http" && (u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback())
}

func (c *aiConfig) validate() error {
	c.Model = strings.TrimSpace(c.Model)
	c.ImageModel = strings.TrimSpace(c.ImageModel)
	c.BaseURL = strings.TrimSuffix(strings.TrimRight(strings.TrimSpace(c.BaseURL), "/"), "/chat/completions")
	c.ImageEndpoint = strings.TrimSpace(c.ImageEndpoint)
	if !modelID.MatchString(c.Model) || !modelID.MatchString(c.ImageModel) {
		return errors.New("请填写有效的文字和图片模型 ID")
	}
	switch c.Effort {
	case "", "low", "high", "max":
	default:
		return errors.New("不支持的推理强度")
	}
	if !validEndpoint(c.BaseURL) || !validEndpoint(c.ImageEndpoint) {
		return errors.New("服务地址需使用 HTTPS 或本机 HTTP，不能包含账号、查询参数或片段")
	}
	c.APIKey, c.ImageKey = strings.TrimSpace(c.APIKey), strings.TrimSpace(c.ImageKey)
	for _, key := range []string{c.APIKey, c.ImageKey} {
		if len(key) > 4096 || strings.ContainsAny(key, "\r\n\x00") {
			return errors.New("API Key 格式无效")
		}
	}
	return nil
}

func (s *Store) storedAI() (aiConfig, error) {
	cfg := aiConfig{aiParameters: defaults}
	raw, err := os.ReadFile(filepath.Join(s.root, "omnix.json"))
	if errors.Is(err, os.ErrNotExist) {
		return cfg, nil
	}
	if err != nil || json.Unmarshal(raw, &cfg) != nil || cfg.validate() != nil {
		return aiConfig{aiParameters: defaults}, errors.New("模型配置无法读取，请重新保存设置")
	}
	return cfg, nil
}

// Never forward an environment key to a user-defined provider.
func (c aiConfig) resolve() (aiConfig, aiSettings) {
	view := aiSettings{aiParameters: c.aiParameters}
	resolve := func(key *string, standard bool, env string) string {
		if *key != "" {
			return "saved"
		}
		if standard {
			*key = strings.TrimSpace(os.Getenv(env))
			if *key != "" {
				return "env"
			}
		}
		return ""
	}
	view.KeySource = resolve(&c.APIKey, c.BaseURL == defaults.BaseURL, "DEEPSEEK_API_KEY")
	view.ImageKeySource = resolve(&c.ImageKey, c.ImageEndpoint == defaults.ImageEndpoint, "ARK_API_KEY")
	return c, view
}

func (s *Store) aiSettings() aiSettings {
	cfg, err := s.storedAI()
	_, view := cfg.resolve()
	if err != nil {
		view.Warning = err.Error()
	}
	return view
}

func (s *Store) configureAI(_ context.Context, in configureAI) (aiSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg := in.aiConfig
	if err := cfg.validate(); err != nil {
		return aiSettings{}, err
	}
	old, _ := s.storedAI()
	if in.ClearKey {
		cfg.APIKey = ""
	} else if cfg.APIKey == "" && cfg.BaseURL == old.BaseURL {
		cfg.APIKey = old.APIKey
	}
	if in.ClearImageKey {
		cfg.ImageKey = ""
	} else if cfg.ImageKey == "" && cfg.ImageEndpoint == old.ImageEndpoint {
		cfg.ImageKey = old.ImageKey
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return aiSettings{}, err
	}
	if err := writeAtomic(filepath.Join(s.root, "omnix.json"), raw); err != nil {
		return aiSettings{}, errors.New("无法保存模型设置，请检查工作区写入权限")
	}
	_, view := cfg.resolve()
	return view, nil
}
