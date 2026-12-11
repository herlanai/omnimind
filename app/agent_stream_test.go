package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"testing"
)

func TestCodeBuddyLegacyArgumentsAndStream(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses a shell CLI fixture")
	}
	dir := t.TempDir()
	binary := filepath.Join(dir, "codebuddy")
	const fixture = `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "--no-session-persistence" ]; then exit 2; fi
done
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"# 标题"}}}'
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"私有推理"}}}'
printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"\n\n**正文**"}}}'
printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"# 标题\n\n**正文**"}]}}'
printf '%s\n' '{"type":"result","is_error":false,"result":"# 标题\n\n**正文**"}'
`
	if err := os.WriteFile(binary, []byte(fixture), 0700); err != nil {
		t.Fatal(err)
	}
	var updates []agentUpdate
	text, err := invokeAgent(context.Background(), "codebuddy", binary, dir, []string{dir}, "测试", func(update agentUpdate) {
		updates = append(updates, update)
	})
	if err != nil {
		t.Fatal(err)
	}
	if text != "# 标题\n\n**正文**" || !reflect.DeepEqual(updates, []agentUpdate{{Text: "# 标题"}, {Text: "\n\n**正文**"}}) {
		t.Fatalf("text %q updates %+v", text, updates)
	}
}

func TestPiStreamsTextAndUsesFinalSnapshot(t *testing.T) {
	var updates []agentUpdate
	stream := agentText{emit: func(update agentUpdate) { updates = append(updates, update) }}
	for _, line := range []string{
		`{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"旧"}}`,
		`{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"新"}]}}`,
	} {
		var event agentEvent
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatal(err)
		}
		if err := stream.accept(event); err != nil {
			t.Fatal(err)
		}
	}
	if !reflect.DeepEqual(updates, []agentUpdate{{Text: "旧"}, {Text: "新", Replace: true}}) {
		t.Fatalf("updates %+v", updates)
	}
}
