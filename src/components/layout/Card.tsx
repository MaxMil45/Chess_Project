import React from 'react';

export const Card: React.FC<{ title?: string; children: React.ReactNode; className?: string }> = ({
  title,
  children,
  className = '',
}) => (
  <div className={`rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 ${className}`}>
    {title && <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2.5">{title}</div>}
    {children}
  </div>
);
