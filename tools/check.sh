#!/bin/sh
# claude plugin test は、下のほかの検証を 1 つも回さない。1 回で失敗を全部挙げる
# ように、どれかが失敗しても残りを回す。
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
typescript=6.0.3
tsc=${TSC:-npx -y -p typescript@$typescript tsc}
failed=''

step() {
  name=$1
  shift
  echo "== $name"
  if "$@"; then
    echo "== $name: ok"
  else
    echo "== $name: FAILED"
    failed="$failed
  $name"
  fi
}

# 型検査は .claude-plugin/types/ を使う。これは、先に一度、対話のセッションで mod を
# 読み込ませると、エンジンが置く。
if [ ! -f "$root/.claude-plugin/types/tsconfig.json" ]; then
  echo "check: .claude-plugin/types/ is missing; start an interactive session once with claude --plugin-dir $root, which writes it" >&2
fi
# 編集ページはブラウザで動くので、型検査を 2 つに分ける。ページの検査は DOM の型を
# 持ちエンジンの型を持たず、mod の検査はその逆。
# $tsc を引用符で囲まない。TSC はコマンドの行で、空白で分ける。
step 'type check: mod' $tsc -p "$root"
step 'type check: editor page' $tsc -p "$root/src/editor"
step 'generated page files' "$root/tools/gen-editor-page.sh" --check
step 'generated example file' "$root/tools/gen-example.sh" --check
step 'claude plugin validate' claude plugin validate "$root"
step 'claude plugin test' claude plugin test "$root"

if [ -n "$failed" ]; then
  echo "check: failed:$failed" >&2
  exit 1
fi
echo "check: all passed"
