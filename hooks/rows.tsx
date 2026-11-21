import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

type $ = EngineInterface

// ボタンは呼び出し側が渡す。band のボタンと編集画面の行の Claude に聞く は押すと先に onBand
// を通り、編集画面の行のほかのボタンは通らない。
export function noticeRow($: $, e: RenderInput<'AbovePrompt'>, key: string, notice: { text: string; quiet: boolean }, buttons: RenderChildren) {
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box key={key} flexWrap="wrap" columnGap={1}>
      <Text color={notice.quiet ? undefined : 'yellow'} dimColor={notice.quiet}>
        {notice.text}
      </Text>
      {buttons}
    </Box>
  )
}
