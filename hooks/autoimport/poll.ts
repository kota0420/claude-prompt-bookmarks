// ページは保存したことをセッションに伝える手段を持たないので、下書きをポーリングする。
// タイマーは watch のある間だけでなくセッションの間ずっと回す。watch の無い間
// runImport は何もせず、止めるためにタイマーを取っておく必要もない。
import type { EngineInterface } from 'claude-code'

import { runImport } from './import.ts'

const POLL_MS = 5000

export function pollSessionStart($: EngineInterface): void {
  $.clock.every(POLL_MS, () => void runImport($))
  // タイマーを待たずに 1 回ポーリングする。mod を読み直すと、置き換えられたモジュールのタイマーは止まり、
  // state に残った watch はここから続く。await しない。セッションの開始が下書きの読み込み
  // を待ってしまう。
  void runImport($)
}
