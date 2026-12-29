package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOmniXSettings(t *testing.T) {
	t.Setenv("DEEPSEEK_API_KEY", "private-text")
	t.Setenv("ARK_API_KEY", "private-image")
	ctx := context.Background()
	s := &Store{root: t.TempDir()}
	view := s.aiSettings()
	if view.Model != "deepseek-flash" || view.KeySource != "env" || view.ImageKeySource != "env" {
		t.Fatalf("unexpected defaults: %+v", view)
	}
	cfg := aiConfig{aiParameters: defaults, APIKey: "saved-key"}
	cfg.Model = "vendor/custom:12b"
	cfg.Effort = "high"
	view, err := s.configureAI(ctx, configureAI{aiConfig: cfg})
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(s.root, "omnix.json")
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("insecure config permissions: %v %v", info, err)
	}
	raw, _ := os.ReadFile(path)
	public, _ := json.Marshal(view)
	if strings.Contains(string(raw), "private-") || strings.Contains(string(public), "saved-key") || strings.Contains(string(public), "private-") {
		t.Fatal("credential leaked from source")
	}
	cfg.APIKey = ""
	view, err = (&Store{root: s.root}).configureAI(ctx, configureAI{aiConfig: cfg})
	if err != nil || view.KeySource != "saved" || view.Model != cfg.Model || view.Effort != cfg.Effort {
		t.Fatalf("lost settings: %v %+v", err, view)
	}
	for _, url := range []string{"http://remote.invalid", "https://secret@host", "https://foo/path?key=x", "data:text/plain,foo"} {
		cfg.BaseURL = url
		if _, err := s.configureAI(ctx, configureAI{aiConfig: cfg}); err == nil {
			t.Errorf("accepted %q", url)
		}
	}
	cfg.BaseURL = "https://example.org/v1/chat/completions/"
	cfg.ImageEndpoint = "https://example.org/test"
	view, err = s.configureAI(ctx, configureAI{aiConfig: cfg})
	if err != nil || view.BaseURL != "https://example.org/v1" || view.KeySource != "" || view.ImageKeySource != "" {
		t.Fatalf("reused credentials after changing endpoint: %v %+v", err, view)
	}
}

func mockOmniX(t *testing.T, handler http.HandlerFunc) (*Store, aiConfig) {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	s := &Store{root: t.TempDir()}
	t.Cleanup(s.close)
	cfg := aiConfig{aiParameters: defaults, APIKey: "demo-key"}
	cfg.Model, cfg.Effort, cfg.BaseURL = "writer-1", "high", server.URL+"/v1"
	if _, err := s.configureAI(t.Context(), configureAI{aiConfig: cfg}); err != nil {
		t.Fatal(err)
	}
	return s, cfg
}

func streamChunks(w http.ResponseWriter, chunks ...string) {
	w.Header().Set("Content-Type", "text/event-stream")
	for _, text := range chunks {
		delta, _ := json.Marshal(text)
		fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%s}}]}\n\n", delta)
		w.(http.Flusher).Flush()
	}
	io.WriteString(w, "data: [DONE]\n\n")
}

func TestOmniXVisionStreamAndPersistence(t *testing.T) {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2)), nil); err != nil {
		t.Fatal(err)
	}
	data := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
	s, _ := mockOmniX(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer demo-key" {
			t.Error("wrong provider route")
		}
		body, _ := io.ReadAll(r.Body)
		for _, part := range []string{`"stream":true`, `"model":"writer-1"`, `"reasoning_effort":"high"`, `"type":"image_url"`, data, "文字附件内容", "把注意力还给生活", "网页内容"} {
			if !bytes.Contains(body, []byte(part)) {
				t.Errorf("missing request part %.30s", part)
			}
		}
		io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"private\"}}]}\n\n")
		streamChunks(w, "# 标题", "\n\n**正文**")
	})
	key := DocumentKey{Project: "slow-notes", ID: "attention"}
	var updates []string
	reply, err := s.runAgent(t.Context(), AgentRequest{DocumentKey: key, Mode: "chat", Prompt: "提取内容", Reference: "网页内容", Attachments: []attachment{{Name: "a.jpg", Image: data}, {Name: "b.txt", Text: "文字附件内容"}}}, func(u agentUpdate) { updates = append(updates, u.Text) })
	if err != nil || reply.Assistant.Text != "# 标题\n\n**正文**" || len(updates) != 2 || updates[0] != "# 标题" || reply.Assistant.Agent != "omnix" || reply.Assistant.Model != "writer-1" {
		t.Fatalf("stream: %v %+v %+v", err, reply, updates)
	}
	s.close()
	history, err := s.conversation(t.Context(), ConversationRequest{DocumentKey: key})
	raw, _ := json.Marshal(history)
	if err != nil || len(history.Messages) != 2 || strings.Contains(string(raw), "private") || strings.Contains(string(raw), "base64") || strings.Contains(string(raw), "demo-key") {
		t.Fatalf("invalid saved history: %v", err)
	}
}

func TestOmniXToolAndRevision(t *testing.T) {
	s, _ := mockOmniX(t, func(w http.ResponseWriter, r *http.Request) {
		req, _ := io.ReadAll(r.Body)
		if !bytes.Contains(req, []byte("list_project_media")) {
			t.Error("missing media tool")
		}
		if !bytes.Contains(req, []byte(`"role":"tool"`)) {
			io.WriteString(w, `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"list_project_media","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`+"\n\ndata: [DONE]\n\n")
			return
		}
		if !bytes.Contains(req, []byte("花朵")) || bytes.Contains(req, []byte("其他项目")) {
			t.Error("invalid project scope")
		}
		streamChunks(w, `{"proposal":"新段落`, `","message":"已润色"}`)
	})
	key := DocumentKey{Project: "slow-notes", ID: "attention"}
	for id, name := range map[string]string{"slow-notes": "花朵", "scraps": "其他项目"} {
		if err := s.registerMaterial(id, material{Name: name, URL: "/generated-media/012345678901234567890123.png"}); err != nil {
			t.Fatal(err)
		}
	}
	reply, err := s.runAgent(t.Context(), AgentRequest{DocumentKey: key, Mode: "edit", Selection: "早晨醒来", Prompt: "参考素材库润色这一段"}, func(agentUpdate) {})
	m := reply.Assistant
	if err != nil || m.Status != "pending" || m.Proposal != "新段落" || m.Base != "早晨醒来" {
		t.Fatalf("bad suggestion: %+v %v", m, err)
	}
	doc, err := (&API{store: s}).resolveRevision(t.Context(), revisionRequest{DocumentKey: key, Message: m.ID, Apply: true})
	if err != nil || !strings.HasPrefix(doc.Body, "新段落，") {
		t.Fatalf("did not apply revision: %v", err)
	}
}

func TestOmniXStopsAndRejectsPartialOutput(t *testing.T) {
	for _, kind := range []string{"stop", "truncated", "unauthorized", "oversize"} {
		t.Run(kind, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			s, cfg := mockOmniX(t, func(w http.ResponseWriter, r *http.Request) {
				if kind == "unauthorized" {
					http.Error(w, "demo-key", 401)
					return
				}
				if kind == "oversize" {
					streamChunks(w, strings.Repeat("x", maxAgentText+1))
					return
				}
				io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n")
				w.(http.Flusher).Flush()
				if kind == "stop" {
					<-r.Context().Done()
				}
			})
			text, err := s.invokeAgent(ctx, cfg, AgentRequest{}, "测试", "你好", nil, func(agentUpdate) {
				if kind == "stop" {
					cancel()
				}
			})
			if err == nil || strings.Contains(err.Error(), "demo-key") || (kind == "stop" && text != "partial") || (kind != "stop" && text != "") {
				t.Fatalf("unsafe result: %q %v", text, err)
			}
		})
	}
}
