package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const maxAgentText = 45000

type agentUpdate struct {
	Text    string `json:"text"`
	Replace bool   `json:"replace,omitempty"`
}

type agentText struct {
	images  []string
	builder strings.Builder
	emit    func(agentUpdate)
}

func (s *agentText) update(text string, replace bool) error {
	if text == "" {
		return nil
	}
	if replace {
		current := s.builder.String()
		if strings.HasPrefix(text, current) {
			text, replace = text[len(current):], false
		} else {
			s.builder.Reset()
		}
	}
	if s.builder.Len()+len(text) > maxAgentText {
		return errors.New("回复超出长度上限，请缩小修改范围")
	}
	if text != "" {
		s.builder.WriteString(text)
		s.emit(agentUpdate{Text: text, Replace: replace})
	}
	return nil
}

type textBlock struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type agentMessage struct {
	Role         string      `json:"role"`
	StopReason   string      `json:"stopReason"`
	ErrorMessage string      `json:"errorMessage"`
	Content      []textBlock `json:"content"`
}

func (m agentMessage) text() string {
	var text strings.Builder
	for _, part := range m.Content {
		if part.Type == "text" {
			text.WriteString(part.Text)
		}
	}
	return text.String()
}

type agentEvent struct {
	Type    string          `json:"type"`
	Message agentMessage    `json:"message"`
	Result  string          `json:"result"`
	IsError bool            `json:"is_error"`
	Parent  json.RawMessage `json:"parent_tool_use_id"`
	Event   struct {
		Type  string `json:"type"`
		Delta struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"delta"`
		Block textBlock `json:"content_block"`
	} `json:"event"`
	PiEvent struct {
		Type  string `json:"type"`
		Delta string `json:"delta"`
	} `json:"assistantMessageEvent"`
}

func (s *agentText) accept(event agentEvent) error {
	if len(event.Parent) > 0 && string(event.Parent) != "null" {
		return nil
	}
	switch event.Type {
	case "stream_event":
		if event.Event.Type == "content_block_delta" && event.Event.Delta.Type == "text_delta" {
			return s.update(event.Event.Delta.Text, false)
		}
		if event.Event.Type == "content_block_start" && event.Event.Block.Type == "text" {
			return s.update(event.Event.Block.Text, false)
		}
	case "message_update":
		if event.PiEvent.Type == "text_delta" {
			return s.update(event.PiEvent.Delta, false)
		}
	case "assistant", "message_end":
		if event.Type == "assistant" || event.Message.Role == "assistant" {
			if event.Message.StopReason == "error" || event.Message.StopReason == "aborted" {
				return formatAgentError(event.Message.ErrorMessage)
			}
			return s.update(event.Message.text(), true)
		}
	case "result":
		if event.IsError {
			return formatAgentError(event.Result)
		}
		return s.update(event.Result, true)
	}
	return nil
}

func invokeAgent(ctx context.Context, id, binary, dir string, paths []string, prompt string, choice ModelChoice, images []string, emit func(agentUpdate)) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	stream := &agentText{emit: emit, images: images}
	var err error
	if id == "codex" {
		err = streamCodex(ctx, cancel, binary, dir, paths, prompt, choice, stream, nil)
	} else {
		err = streamPrintAgent(ctx, cancel, id, binary, dir, paths, prompt, choice, stream)
	}
	if ctx.Err() == context.DeadlineExceeded {
		return "", errors.New("智能体响应超时（3 分钟）")
	}
	text := strings.TrimSpace(stream.builder.String())
	if err != nil {
		return text, err
	}
	if text == "" {
		return "", errors.New("智能体返回了空回复")
	}
	return text, nil
}

func streamPrintAgent(ctx context.Context, cancel context.CancelFunc, id, binary, dir string, paths []string, prompt string, choice ModelChoice, stream *agentText) error {
	var args []string
	switch id {
	case "claude", "codebuddy":
		args = []string{"-p", "--tools", "", "--strict-mcp-config", "--output-format", "stream-json", "--verbose", "--include-partial-messages"}
		if id == "claude" {
			args = append(args, "--no-session-persistence")
		}
	case "pi":
		args = []string{"-p", "--mode", "json", "--no-session", "--no-tools", "--no-extensions", "--no-skills"}
	}
	if choice.Model != "" {
		args = append(args, "--model", choice.Model)
	}
	if choice.Effort != "" {
		flag := "--effort"
		if id == "pi" {
			flag = "--thinking"
		}
		args = append(args, flag, choice.Effort)
	}
	if id == "pi" {
		args = append(args, "--", prompt)
	}
	if len(stream.images) > 0 {
		if id == "pi" {
			return errors.New("图片识别请使用 Codex、CodeBuddy 或 Claude 的视觉模型")
		}
		args = append(args, "--input-format", "stream-json")
		blocks := []any{map[string]string{"type": "text", "text": prompt}}
		for _, url := range stream.images {
			_, data, _ := strings.Cut(url, ",")
			blocks = append(blocks, map[string]any{"type": "image", "source": map[string]string{"type": "base64", "media_type": "image/jpeg", "data": data}})
		}
		payload, err := json.Marshal(map[string]any{"type": "user", "message": map[string]any{"role": "user", "content": blocks}})
		if err != nil {
			return err
		}
		prompt = string(payload) + "\n"
	}
	cmd := agentCommand(ctx, binary, dir, paths, args...)
	if id != "pi" {
		cmd.Stdin = strings.NewReader(prompt)
	}
	stderr, diagnostics := &limitedBuffer{limit: 4000}, &limitedBuffer{limit: 4000}
	cmd.Stderr = stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return formatAgentError(err.Error())
	}
	scanner := agentScanner(stdout)
	for scanner.Scan() {
		var event agentEvent
		if json.Unmarshal(scanner.Bytes(), &event) != nil {
			fmt.Fprintln(diagnostics, scanner.Text())
			continue
		}
		if err := stream.accept(event); err != nil {
			cancel()
			_ = cmd.Wait()
			return err
		}
	}
	if err := scanner.Err(); err != nil {
		cancel()
		_ = cmd.Wait()
		return formatAgentError(err.Error())
	}
	if err := cmd.Wait(); err != nil {
		return processAgentError(err, stderr.String(), diagnostics.String())
	}
	return nil
}

func agentCommand(ctx context.Context, binary, dir string, paths []string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, binary, args...)
	configureAgentProcess(cmd)
	cmd.Dir, cmd.WaitDelay = dir, 2*time.Second
	// The GUI might find a CLI in an NVM directory even when Finder's PATH omits node.
	cmd.Env = append(os.Environ(), "PATH="+filepath.Dir(binary)+string(os.PathListSeparator)+strings.Join(paths, string(os.PathListSeparator)), "NO_COLOR=1")
	return cmd
}

func agentScanner(input io.Reader) *bufio.Scanner {
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 32<<10), 4<<20)
	return scanner
}

func processAgentError(err error, detail, fallback string) error {
	if strings.TrimSpace(detail) == "" {
		detail = fallback
	}
	if strings.TrimSpace(detail) == "" {
		detail = err.Error()
	}
	return formatAgentError(detail)
}

func formatAgentError(detail string) error {
	text := []rune(strings.TrimSpace(detail))
	return fmt.Errorf("智能体调用失败：%s", string(text[:min(1400, len(text))]))
}

type limitedBuffer struct {
	bytes.Buffer
	limit int
}

func (b *limitedBuffer) Write(data []byte) (int, error) {
	keep := min(len(data), max(0, b.limit-b.Len()))
	_, _ = b.Buffer.Write(data[:keep])
	return len(data), nil
}
