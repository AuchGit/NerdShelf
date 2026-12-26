// Small status dot from the AuchLauncher presence: green online, yellow
// away, red do-not-disturb, hollow when offline (or not using the launcher).

import { presenceInfo } from '../../lib/campaignFriends'

const COLOR = {
  online: 'var(--color-success, #3fb950)',
  afk: 'var(--color-warning, #e0af68)',
  dnd: 'var(--color-danger, #f7768e)',
}

export default function OnlineDot({ meta, size = 8, style }) {
  const info = presenceInfo(meta)
  const base = {
    display: 'inline-block', width: size, height: size, borderRadius: '50%',
    flexShrink: 0, verticalAlign: 'middle', ...style,
  }
  if (!info) {
    return <span title="Offline" aria-label="Offline"
      style={{ ...base, border: '1px solid var(--color-text-dim)', opacity: 0.6 }} />
  }
  return <span title={info.label} aria-label={info.label}
    style={{ ...base, background: COLOR[info.status] }} />
}
