import React, { useEffect, useRef } from 'react';
import { PanelLeft, X } from 'lucide-react';

interface ResponsiveSidebarProps {
  open: boolean;
  inlineOnMobile?: boolean;
  onClose: () => void;
  title: string;
  desktopWidthClass: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Keeps a single mounted sidebar instance so child state (fetched game lists, filters, scroll)
 * survives opening/closing on mobile. Renders as an accessible slide-over dialog drawer below `lg`
 * and a static left column at `lg+`.
 */
export const ResponsiveSidebar: React.FC<ResponsiveSidebarProps> = ({
  open,
  inlineOnMobile = false,
  onClose,
  title,
  desktopWidthClass,
  className = '',
  children,
}) => {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      openerRef.current?.focus?.();
    };
  }, [open, onClose]);

  return (
    <>
      {open && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] lg:hidden"
          aria-hidden="true"
        />
      )}
      <div
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        aria-label={open ? title : undefined}
        className={`${
          open
            ? 'fixed inset-y-0 left-0 z-50 flex w-[min(88vw,340px)] shadow-2xl'
            : inlineOnMobile ? 'flex' : 'hidden'
        } lg:static lg:z-auto lg:flex lg:shadow-none ${desktopWidthClass} shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex-col min-h-0 ${className}`}
      >
        <div hidden={inlineOnMobile} className="lg:hidden shrink-0 flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.07] bg-[#181714]">
          <span className="text-xs font-extrabold text-white tracking-tight">{title}</span>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="p-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </>
  );
};

interface MobileTopBarProps {
  buttonLabel: string;
  title: string;
  subtitle?: string;
  onOpen: () => void;
  rightSlot?: React.ReactNode;
}

/** Compact mobile-only header bar (`lg:hidden`) for opening the left selector drawer. */
export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  buttonLabel,
  title,
  subtitle,
  onOpen,
  rightSlot,
}) => (
  <div className="lg:hidden shrink-0 flex items-center gap-2 px-3 py-2 bg-[#1d1c19] border-b border-white/[0.07]">
    <button
      type="button"
      onClick={onOpen}
      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] border border-white/[0.08] text-zinc-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
    >
      <PanelLeft className="w-3.5 h-3.5 text-[#81b64c]" />
      {buttonLabel}
    </button>
    <div className="min-w-0 flex-1">
      <div className="text-xs font-bold text-white truncate">{title}</div>
      {subtitle && <div className="text-[11px] text-zinc-400 truncate">{subtitle}</div>}
    </div>
    {rightSlot && <div className="shrink-0 flex items-center gap-1.5">{rightSlot}</div>}
  </div>
);
