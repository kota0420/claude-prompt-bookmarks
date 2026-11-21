// 型はここに置き、src がここから import する（逆にしない）。このファイルは plugin.json
// が名指す state の契約で、契約のファイルは何も import できない。plugin.json が名指す
// のは 1 つなので、ブックマークのファイルの最後の読み込み（hooks/file.ts）、band
// （hooks/band-state.ts と、その穴埋め欄の hooks/placeholders.tsx）、編集画面
// （hooks/editor-notice.ts）とその自動の取り込み（hooks/autoimport/）を 1 つにまとめ、
// それぞれ下の自分の節に置く。

// ── ブックマーク

export type Bookmark = { label: string; folder?: string; send: string }

export type Problem = { severity: 'error' | 'warning'; message: string }

// state では使わない。編集画面（src/editor/page.js）がここから名指すので置く。
export type Step = -1 | 1 | 'first' | 'last'

// ── ブックマークのファイルの最後の読み込み

// band はこれをもとに描く。unreadable は読み込みが失敗した理由（フォルダだった、権限が
// 無い、ファイルの置き場所が見つからない。最後のときは path が ""）で、何も読めて
// いない。読めたときは null。
export type Loaded = {
  path: string
  bookmarks: Bookmark[]
  problems: Problem[]
  // ファイルが無いときは null
  mtimeMs: number | null
  unreadable: string | null
}

// ── band の state

// バーの画面。open は開いたフォルダ（無ければ null）、editing はバーのボタンが送らずに
// 登録欄でブックマークを開く間 true、`form` は登録欄で、閉じている間 null。
// バー・編集モード・登録欄のどれか 1 つにせず平らに持つのは、band が同時に 2 つ以上を
// 見せるため。登録欄を開いたままフォルダを押すと、そのボタンが開いた形に変わり、登録欄
// を閉じるとフォルダが開いている。＋ の登録欄の上で 編集 を押すと項目が薄くなる。
export type View = { open: string | null; editing: boolean; form: Form | null }

// opened は前の登録欄の入力と見分けるのに使う。target は ＋ からは null。folder はバーなら ""。
export type Form = {
  opened: number
  target: { label: string; folder?: string } | null
  send: string
  label: string
  folder: string
  newFolder: string | null
  deleting: boolean
  error: string | null
}

// 押したブックマークのプレースホルダを聞く穴埋め欄。閉じている間、state は null。opened は、
// Form の opened と同じく、前の穴埋め欄の入力と見分けるため。typed は穴埋め欄が
// 開いた時に入力欄にあった文で、穴埋め欄が閉じると入力欄に戻す。
export type Asking = { opened: number; bookmark: Bookmark; names: string[]; values: Record<string, string>; error: string | null; typed: Kept | null }

export type Kept = { text: string; cursor: number }

// band の通知。無い間、state は null。前に押した時の通知が残ると誤解させるので、
// 次にブックマークか ＋ を押すと消える。quiet は警告でなく案内として薄く描く。
// 編集画面の通知は別（EditorNotice）。
export type Notice = { text: string; quiet: boolean }

// band が入力欄に戻せなかった文。1 つずつ、戻せなかったと言う通知に入れ、来た順に
// 並べる。id は、それぞれの 閉じる が自分の文を見分けるため。ほかにこの文を持つものが
// 無いので、Notice と分け、押しても消さない。
export type HeldTexts = { id: number; text: string }[]

// ── 編集画面の state

// 編集画面の通知で、自分の行に出す。band を押しても残り、閉じる を押すか、
// 編集画面の次の仕事で置き換わる。act は出す次の手のボタンで、redraft はファイルから下書きを
// 作り直し、remake は編集ページを作り直す。ask は Claude に聞く を出すこと。
export type EditorNotice = { text: string; quiet: boolean; act?: 'redraft' | 'remake'; ask?: boolean }

// band の上の編集画面の行。tools はこのセッションが Artifact と ArtifactData を呼べるか
// （headless のセッションや一部の組織では呼べない）。
export type Editor = { tools: boolean; notice: EditorNotice | null }

// ── 自動の取り込みの state

// 編集ページと下書きに今かかっているもの。画面で編集 を押したもの（'open'）か、
// ポーリングの 1 回（'import'）。どちらでもない間、state は null。
export type Busy = 'open' | 'import'

// まだ済んでいない下書きの rebase。ファイルは下書きのバージョン from から書いたが、
// 下書きの base を、書いたものの sha256 である base にまだ移していない。
export type Rebase = { base: string; from: number }

// 自動の取り込みの期限付きの状態。watch の無い間、state は null。seen は最後に扱った
// 下書きのバージョン（null なら、今あるバージョンを新しいものとして扱う）。moved は最後
// に until を延ばしたバージョンで、このマシンのファイルのせいで取り込めなかった
// バージョンが until を延ばすのを、ポーリングの 1 回ごとでなく 1 度だけにするため。failing は下書きか、このマシンのファイルの、
// 読み書きが続けて失敗した回数。unfit は、最後に扱ったバージョンを取り込めなかったと
// 編集画面の行が言っていること。後のエラーの無いバージョンがその通知を取り消せるように
// 持つ。rebase は最後の取り込みが残したもの。
export type Watch = { until: number; seen: number | null; moved: number | null; failing: number; unfit: boolean; rebase: Rebase | null }

declare module 'claude-code' {
  interface PluginState {
    'prompt-bookmarks': { loaded: Loaded | null; view: View; asking: Asking | null; notice: Notice | null; held: HeldTexts; editor: Editor; busy: Busy | null; watch: Watch | null }
  }
}
