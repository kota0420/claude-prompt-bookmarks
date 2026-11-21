// claude plugin validate は、env の名前と state の key を、ここからの import をたどって
// 見つける。ここからたどれないファイルにあると見つからない。エンジンに触るもの（$、on、
// atom）は hooks/ に、ほかは src/ に置き、テストはエンジン無しでそれを呼ぶ。
//
// hooks/ のファイルの分け方を決める 2 つの決まり。atom は、宣言したファイルの中でしか
// 読み書きできない。ほかのファイルは、そのファイルの名前付きの関数を通す。$ は、ファイル
// のトップレベルで名前を付けた関数（同じファイルのものか、名前で import したもの）にしか渡せ
// ない。値として渡した関数には渡せない。
import type { Register } from 'claude-code'

import { pollSessionStart } from './autoimport/poll.ts'
import { bandTree, registerBand } from './band.tsx'
import { editorRows, editorSessionStart } from './editor.tsx'
import { fileSessionStart } from './file.ts'

export const register: Register = (on, options) => {
  registerBand(on, options)
  // band と編集画面のフックをここで 1 つにする理由は hooks/band.tsx の先頭。
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // catch しない。band が throw するとこのフックが落ち、エンジンは自分のものを描く。
    // catch すると、band の無い所に編集画面の行が立つ。
    const band = await bandTree($, e)
    // ファイルを最初に読む前は、下にあるものをそのまま描き、編集画面の行は出さない。
    // next(e) が返すエンジンのものを Box に入れて描けるかは試していない。
    if (band === null) return next(e)
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column-reverse">
        {band}
        {await editorRows($, e)}
      </Box>
    )
  })
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await fileSessionStart($)
    await editorSessionStart($)
    // editorSessionStart の後に回す。先に回すと、ポーリングの 1 回が取った busy を
    // editorSessionStart が放してしまう。
    pollSessionStart($)
    return r
  })
}
