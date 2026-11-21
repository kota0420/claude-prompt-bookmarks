// 公開したページのランタイム window.claude のうち、ページが呼ぶものだけ（page.js が
// 下書きのドキュメントを開き、model.js が Port として読み書きする）。形はプラットフォームの
// 型定義（runtime contract 0.2.96）に合わせる。ページからはその型定義を読み込めない。
// claude を省略できる形にするのは、ほかの所で開いたページの写しには無いから。
// page.d.ts という名前にしない。.js と同じ名前の .d.ts を隣に置くと、その .js が型の
// 検査から外れる。ページのモジュールにもしない（ページは素の JavaScript）。

type PageDocument = {
  get(): Promise<{ exists: boolean; data(): Record<string, unknown> | undefined }>
  update(data: Record<string, unknown>): Promise<void>
}

interface Window {
  claude?: {
    use(name: 'db'): Promise<{ collection(path: string): { doc(id: string): PageDocument } } | null>
    use(name: 'user'): Promise<{ id(): Promise<string | null> } | null>
  }
}
