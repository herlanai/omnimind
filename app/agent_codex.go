package main

import (
	"context"
	"encoding/json"
	"errors"
)

type codexItem struct {
	Type      string `json:"type"`
	Text      string `json:"text"`
	Status    string `json:"status"`
	Result    string `json:"result"`
	SavedPath string `json:"savedPath"`
}

type codexFrame struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Result struct {
		Thread struct{ ID string } `json:"thread"`
	} `json:"result"`
	Error  *struct{ Message string } `json:"error"`
	Params struct {
		Delta string    `json:"delta"`
		Item  codexItem `json:"item"`
		Turn  struct {
			Status string                    `json:"status"`
			Error  *struct{ Message string } `json:"error"`
		} `json:"turn"`
	} `json:"params"`
}

func streamCodex(ctx context.Context, cancel context.CancelFunc, binary, dir string, paths []string, prompt string, choice ModelChoice, stream *agentText, onImage func(codexItem) error) error {
	cmd := agentCommand(ctx, binary, dir, paths, "app-server")
	stderr := &limitedBuffer{limit: 4000}
	cmd.Stderr = stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return formatAgentError(err.Error())
	}
	waited := false
	defer func() {
		if !waited {
			_ = in.Close()
			cancel()
			_ = cmd.Wait()
		}
	}()
	writer := json.NewEncoder(in)
	send := func(id int, method string, params map[string]any) error {
		request := map[string]any{"method": method, "params": params}
		if id >= 0 {
			request["id"] = id
		}
		return writer.Encode(request)
	}
	if err := send(0, "initialize", map[string]any{"clientInfo": map[string]string{"name": "omnimind", "version": "0.1.9"}}); err != nil {
		return err
	}
	scanner := agentScanner(out)
	if onImage != nil {
		scanner.Buffer(make([]byte, 32<<10), 34<<20)
	}
	for scanner.Scan() {
		var frame codexFrame
		if json.Unmarshal(scanner.Bytes(), &frame) != nil {
			continue
		}
		if frame.Method != "" && len(frame.ID) > 0 {
			// This headless writing adapter never approves a tool or collects input.
			err = writer.Encode(map[string]any{"id": frame.ID, "error": map[string]any{"code": -32601, "message": "Interactive request unavailable"}})
		} else if frame.Error != nil {
			return formatAgentError(frame.Error.Message)
		} else {
			switch {
			case string(frame.ID) == "0":
				if err := send(-1, "initialized", map[string]any{}); err != nil {
					return err
				}
				err = send(1, "thread/start", map[string]any{"cwd": dir, "ephemeral": true, "approvalPolicy": "never", "sandbox": "read-only"})
			case string(frame.ID) == "1":
				if frame.Result.Thread.ID == "" {
					return errors.New("Codex 未返回会话 ID")
				}
				parts := []map[string]string{{"type": "text", "text": prompt}}
				for _, url := range stream.images {
					parts = append(parts, map[string]string{"type": "image", "url": url})
				}
				turn := map[string]any{
					"threadId": frame.Result.Thread.ID, "input": parts,
				}
				if choice.Model != "" {
					turn["model"] = choice.Model
				}
				if choice.Effort != "" {
					turn["effort"] = choice.Effort
				}
				err = send(2, "turn/start", turn)
			case frame.Method == "item/agentMessage/delta":
				err = stream.update(frame.Params.Delta, false)
			case frame.Method == "item/completed" && frame.Params.Item.Type == "imageGeneration" && onImage != nil:
				err = onImage(frame.Params.Item)
			case frame.Method == "item/completed" && frame.Params.Item.Type == "agentMessage":
				err = stream.update(frame.Params.Item.Text, true)
			case frame.Method == "turn/completed":
				if frame.Params.Turn.Error != nil {
					return formatAgentError(frame.Params.Turn.Error.Message)
				}
				if frame.Params.Turn.Status != "completed" {
					return errors.New("Codex 未完成本次生成")
				}
				return nil
			}
		}
		if err != nil {
			return err
		}
	}
	if err := scanner.Err(); err != nil {
		return formatAgentError(err.Error())
	}
	err = cmd.Wait()
	waited = true
	if err == nil {
		err = errors.New("Codex 流提前关闭")
	}
	return processAgentError(err, stderr.String(), "")
}
