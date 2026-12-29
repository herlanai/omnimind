package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

const layoutPalette = `"name":"山海","paper":"#FAFAFA","ink":"#102030","accent":"#206680"`

func TestArticleLayoutContract(t *testing.T) {
	for _, suffix := range []string{
		`,"lead":"red;background:url(x)"`, `,"html":"<style></style>"`, `,"css":"body{}"`,
		`,"titleAlign":"right"`, `,"quote":"foo"`, `,"font":"monospace"`, `,"heading":"hidden"`,
		`,"fontSize":14`, `,"fontSize":16.5`, `,"lineHeight":2.21`, `,"imageRadius":21`, `,"paragraphGap":0.6`,
	} {
		if layout, err := parseArticleLayout("{" + layoutPalette + suffix + "}"); err == nil || layout != nil {
			t.Errorf("accepted invalid parameter %s", suffix)
		}
	}
	for _, bad := range []string{
		"{}", "<html>", "{" + layoutPalette + "}{}", "{" + layoutPalette + "} trailing",
		"{" + strings.ReplaceAll(layoutPalette, "山海", "<script>") + "}",
		"{" + strings.ReplaceAll(layoutPalette, "山海", strings.Repeat("风", 13)) + "}",
		"{" + strings.ReplaceAll(layoutPalette, "#FAFAFA", "red") + "}",
		"{" + strings.ReplaceAll(layoutPalette, "#102030", "#FFFFFF;color:red") + "}",
	} {
		if layout, err := parseArticleLayout(bad); err == nil || layout != nil {
			t.Errorf("accepted invalid response %s", bad)
		}
	}
	got, err := parseArticleLayout("{" + strings.ReplaceAll(layoutPalette, "山海", " 午夜蓝 02·A-B ") + "}")
	if err != nil || got.Name != "午夜蓝 02·A-B" || got.FontSize != 16 || got.Heading != "line" || got.Lead != "plain" || got.ImageRadius != 8 {
		t.Fatalf("could not fill optional fields: %v, %+v", err, got)
	}
}

func TestOmniXLayoutIsReadOnly(t *testing.T) {
	for _, kind := range []string{"success", "cancel", "unauthorized", "invalid", "slides"} {
		t.Run(kind, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			const requirement = "像山水杂志，勿调用素材库"
			s, _ := mockOmniX(t, func(w http.ResponseWriter, r *http.Request) {
				var req struct {
					Tools    []any                            `json:"tools"`
					Messages []struct{ Role, Content string } `json:"messages"`
				}
				if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
					t.Error(err)
				}
				if len(req.Tools) != 0 || len(req.Messages) != 2 {
					t.Error("layout must not include tools or extra messages")
				}
				for _, m := range req.Messages {
					if m.Role != "user" {
						continue
					}
					for _, part := range []string{requirement, "当前版式", "上一版式", "文章标题", "标题小节", "保存的正文", "〔配图〕"} {
						if !strings.Contains(m.Content, part) {
							t.Errorf("missing layout input %q", part)
						}
					}
					for _, bad := range []string{"data:image", "https://", "secret", "generated-media", "PRIVATE", "末尾"} {
						if strings.Contains(m.Content, bad) {
							t.Errorf("leaked %q into prompt", bad)
						}
					}
					if utf8.RuneCountInString(m.Content) > 2100 {
						t.Error("unbounded sample")
					}
				}
				switch kind {
				case "success":
					streamChunks(w, "```json\n{"+layoutPalette, `,"font":"serif","heading":"center","quote":"panel","titleAlign":"center","lead":"accent","fontSize":18,"lineHeight":1.6,"paragraphGap":1.8,"imageRadius":0}`+"\n```")
				case "cancel":
					w.Header().Set("Content-Type", "text/event-stream")
					w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"{\"}}]}\n\n"))
					w.(http.Flusher).Flush()
					cancel()
					select {
					case <-r.Context().Done():
					case <-time.After(time.Second):
					}
				case "unauthorized":
					http.Error(w, "demo-key", http.StatusUnauthorized)
				case "invalid":
					streamChunks(w, `{"css":"demo-key"}`)
				default:
					t.Error("unexpected provider call")
				}
			})
			key := DocumentKey{Project: "slow-notes", ID: "attention"}
			if kind == "slides" {
				key.ID = "issue"
			}
			if err := s.edit(key, func(d *Document) error {
				d.Title = "文章标题"
				d.Body = "## 标题小节\n\n保存的正文 ![PRIVATE](data:image/png;base64,SECRET) ![图片](/generated-media/012345678901234567890123.png)\n\n[参考](https://secret.test) https://secret.example\n\n<img src=\"https://secret.test/img.jpg\">\n\n" + strings.Repeat("段", 2100) + "末尾"
				d.Messages = append(d.Messages, Message{ID: "history", Role: "user", Text: "PRIVATE"})
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			snapshot := func() (Workspace, []VersionInfo) {
				t.Helper()
				ws, err := s.load()
				if err != nil {
					t.Fatal(err)
				}
				versions, err := s.versions(t.Context(), VersionRequest{DocumentKey: key})
				if err != nil {
					t.Fatal(err)
				}
				return ws, versions
			}
			before, versions := snapshot()
			in := AgentRequest{DocumentKey: key, Mode: "layout", Prompt: requirement, Reference: `{"name":"上一版式"}`, Selection: "PRIVATE", Attachments: []attachment{{Name: "private.txt", Text: "PRIVATE"}}}
			reply, err := s.runAgent(ctx, in, func(agentUpdate) { t.Error("partial layout escaped") })
			if kind == "success" {
				if err != nil || reply.Layout == nil || reply.Layout.Name != "山海" || reply.Layout.Heading != "center" || reply.Layout.ImageRadius != 0 {
					t.Fatalf("invalid layout response: %+v %v", reply, err)
				}
				raw, _ := json.Marshal(agentResult{Done: true, Reply: reply})
				if !strings.Contains(string(raw), `"layout":{"name":"山海"`) {
					t.Fatal("missing reply.layout")
				}
			} else if err == nil || reply.Layout != nil || strings.Contains(err.Error(), "demo-key") {
				t.Fatalf("unsafe response %+v: %v", reply, err)
			} else if kind == "cancel" && !strings.Contains(err.Error(), "取消") || kind == "invalid" && !errors.Is(err, errLayout) {
				t.Fatalf("unexpected error: %v", err)
			}
			s.close()
			after, afterVersions := snapshot()
			if !reflect.DeepEqual(before, after) || !reflect.DeepEqual(versions, afterVersions) {
				t.Fatal("layout generation altered workspace, conversation or revision history")
			}
		})
	}
}

func TestLayoutRequestIDIsolatesCancellation(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	started := make(chan struct{})
	s, _ := mockOmniX(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.(http.Flusher).Flush()
		close(started)
		select {
		case <-r.Context().Done():
		case <-ctx.Done():
		}
	})
	api := &API{store: s, agentContext: ctx}
	key := DocumentKey{Project: "slow-notes", ID: "attention"}
	in := AgentRequest{DocumentKey: key, Mode: "layout", Prompt: "生成版式", RequestID: "current"}
	if ok, err := api.startAgent(ctx, in); err != nil || !ok {
		t.Fatalf("start agent: %v", err)
	}
	defer func() { cancel(); api.jobWorkers.Wait() }()
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal("request not started")
	}
	for _, id := range []string{"", "previous"} {
		wrong := agentJobKey{DocumentKey: key, RequestID: id}
		if ok, err := api.stopAgent(ctx, wrong); err != nil || ok {
			t.Fatalf("stale request %q cancelled active job: %v", id, err)
		}
		if result, err := api.watchAgent(ctx, wrong, nil); err != nil || !result.Done || result.Error == "" {
			t.Fatalf("stale request %q observed active job: %v", id, err)
		}
	}
	current := agentJobKey{DocumentKey: key, RequestID: in.RequestID}
	if ok, err := api.stopAgent(ctx, current); err != nil || !ok {
		t.Fatalf("stop active job: %v", err)
	}
	api.jobWorkers.Wait()
	job := api.jobs[key]
	if job.progress.Len() != 0 || !job.result.Done || !strings.Contains(job.result.Error, "取消") || job.result.Reply.Layout != nil {
		t.Fatalf("invalid cancelled result: %+v", job.result)
	}
}
