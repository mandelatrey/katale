import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Tooltip — shows plain-language help text on hover.
 * Usage: <Tooltip text="What this means"><span>Label</span></Tooltip>
 */
export default function Tooltip({ text, children }) {
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);

  function showTooltip() {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({ left: rect.left + rect.width / 2, bottom: window.innerHeight - rect.top + 6 });
    setVisible(true);
  }

  return (
    <span
      ref={triggerRef}
      style={{ display: 'inline-flex', alignItems: 'center' }}
      onMouseEnter={showTooltip}
      onMouseLeave={() => setVisible(false)}
    >
      {children}
      {visible && position && createPortal(
        <span
          style={{
            position: 'fixed',
            left: position.left,
            bottom: position.bottom,
            transform: 'translateX(-50%)',
            backgroundColor: '#111827',
            color: '#f9fafb',
            fontSize: 11,
            lineHeight: 1.4,
            fontWeight: 400,
            padding: '5px 10px',
            borderRadius: 6,
            whiteSpace: 'normal',
            width: 200,
            textAlign: 'center',
            zIndex: 9999,
            pointerEvents: 'none',
            boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
            fontFamily: 'inherit',
            letterSpacing: 'normal',
            textTransform: 'none',
          }}
        >
          {text}
          <span style={{ position: 'absolute', top: '100%', left: '50%', transform: 'translateX(-50%)', borderWidth: '4px 4px 0 4px', borderStyle: 'solid', borderColor: '#111827 transparent transparent transparent' }} />
        </span>,
        document.body,
      )}
    </span>
  );
}
