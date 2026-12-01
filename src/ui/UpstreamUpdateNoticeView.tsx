import { Icon } from '../components/icons';
import { theme, themeAlpha } from '../theme';

const noticeStyle = {
  position: 'fixed',
  right: 20,
  bottom: 20,
  zIndex: 190,
  width: 'min(360px, calc(100vw - 32px))',
  padding: '12px 14px',
  border: `1px solid ${theme.border}`,
  borderRadius: 10,
  background: theme.panel,
  color: theme.text,
  boxShadow: `0 12px 32px ${themeAlpha.shadow(0.36)}`,
  fontFamily: 'var(--cc-ui-font)',
} as const;

const headerStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
} as const;

const titleStyle = {
  flex: 1,
  fontSize: 13,
  fontWeight: 600,
  color: theme.text,
} as const;

const closeStyle = {
  display: 'grid',
  placeItems: 'center',
  flex: '0 0 auto',
  width: 24,
  height: 24,
  padding: 0,
  border: 'none',
  borderRadius: 999,
  background: theme.panelAlt,
  color: theme.textDim,
  cursor: 'pointer',
  lineHeight: 0,
} as const;

const messageStyle = {
  marginTop: 6,
  fontSize: 12.5,
  lineHeight: 1.5,
  color: theme.textMuted,
} as const;

const footerStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: 8,
  marginTop: 10,
} as const;

const dismissButtonStyle = {
  padding: '5px 10px',
  border: `1px solid ${theme.border}`,
  borderRadius: 6,
  background: theme.panelAlt,
  color: theme.textDim,
  cursor: 'pointer',
  font: 'inherit',
  fontSize: 12,
} as const;

const actionButtonStyle = {
  padding: '5px 12px',
  border: 'none',
  borderRadius: 6,
  background: theme.accent,
  color: theme.onAccent,
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
} as const;

export function UpstreamUpdateNoticeView({
  title = '发现新版本',
  message,
  actionLabel,
  actionDisabled = false,
  closeLabel,
  dismissLabel = '稍后再说',
  onAction,
  onDismiss,
}: {
  title?: string;
  message: string;
  actionLabel?: string;
  actionDisabled?: boolean;
  closeLabel: string;
  dismissLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}) {
  return (
    <div role="status" aria-live="polite" style={noticeStyle}>
      <div style={headerStyle}>
        <span style={{ color: theme.accent, display: 'inline-flex', flexShrink: 0 }}>
          <Icon name="download" size={14} />
        </span>
        <span style={titleStyle}>{title}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={closeLabel}
          title={closeLabel}
          style={closeStyle}
        >
          <Icon name="x" size={14} />
        </button>
      </div>
      <div style={messageStyle}>{message}</div>
      <div style={footerStyle}>
        <button
          type="button"
          onClick={onDismiss}
          style={dismissButtonStyle}
        >
          {dismissLabel}
        </button>
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            disabled={actionDisabled}
            style={{
              ...actionButtonStyle,
              opacity: actionDisabled ? 0.65 : 1,
              cursor: actionDisabled ? 'default' : 'pointer',
            }}
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
