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
	text, err := invokeAgent(context.Background(), "codebuddy", binary, dir, []string{dir}, "测试", ModelChoice{}, nil, func(update agentUpdate) {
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

func TestModelChoiceReachesAgent(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses shell fixtures")
	}
	fixtures := map[string]string{
		"codebuddy": `case " $* " in
 *" --model demo --effort high "*) echo '{"type":"result","result":"ok"}' ;;
 *) exit 2 ;;
esac`,
		"pi": `case " $* " in
 *" --model demo --thinking high -- test "*) echo '{"type":"result","result":"ok"}' ;;
 *) exit 2 ;;
esac`,
		"codex": `read -r init
echo '{"id":0,"result":{}}'
read -r initialized
read -r thread
echo '{"id":1,"result":{"thread":{"id":"test"}}}'
read -r turn
case "$turn" in
 *'"effort":"high"'*'"model":"demo"'*) echo '{"method":"item/agentMessage/delta","params":{"delta":"ok"}}' ;;
 *) exit 2 ;;
esac
echo '{"method":"turn/completed","params":{"turn":{"status":"completed"}}}'`,
	}
	for id, fixture := range fixtures {
		t.Run(id, func(t *testing.T) {
			dir := t.TempDir()
			binary := filepath.Join(dir, id)
			if err := os.WriteFile(binary, []byte("#!/bin/sh\n"+fixture+"\n"), 0700); err != nil {
				t.Fatal(err)
			}
			text, err := invokeAgent(context.Background(), id, binary, dir, []string{dir}, "test", ModelChoice{Model: "demo", Effort: "high"}, nil, func(agentUpdate) {})
			if err != nil || text != "ok" {
				t.Fatalf("reply %q, error %v", text, err)
			}
		})
	}
}
