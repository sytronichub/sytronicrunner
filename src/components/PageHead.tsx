import type { ReactNode } from 'react';

export function PageHead({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div className="page-head-copy">
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {children ? <div className="page-head-actions">{children}</div> : null}
    </div>
  );
}
