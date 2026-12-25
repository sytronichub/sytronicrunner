import { Activity } from 'lucide-react';
import { useApp } from '../app-context';
import { ActivityIcon } from '../components/ActivityIcon';
import { PageHead } from '../components/PageHead';
import { dayLabel, formatClock, formatDate } from '../lib/format';
import type { ActivityEntry } from '../types';

function groupActivity(entries: ActivityEntry[], locale: string): { label: string; entries: ActivityEntry[] }[] {
  const groups: { label: string; entries: ActivityEntry[] }[] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.at, locale);
    const current = groups[groups.length - 1];
    if (current && current.label === label) current.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}

export function ActivityPage() {
  const app = useApp();
  const { t, locale } = app;
  const activity = app.data.workspace.activity.filter((entry) => entry.profileId === app.activeProfile?.id);
  const groups = groupActivity(activity, locale);

  return (
    <div className="page page--activity">
      <PageHead title={t('activity.title')} subtitle={t('activity.subtitle')} />

      {activity.length === 0 ? (
        <section className="panel simple-empty">
          <div className="simple-empty-icon">
            <Activity size={22} strokeWidth={1.7} />
          </div>
          <h2>{t('activity.emptyTitle')}</h2>
          <p>{t('activity.emptyBody')}</p>
        </section>
      ) : (
        <div className="activity-feed">
          {groups.map((group) => (
            <section key={group.label} className="activity-group">
              <h2 className="activity-day">{group.label}</h2>
              <div className="panel activity-list">
                {group.entries.map((entry) => (
                  <div key={entry.id} className="activity-row">
                    <span className="activity-icon activity-icon--large">
                      <ActivityIcon kind={entry.kind} size={15} />
                    </span>
                    <div className="activity-copy">
                      <strong>{entry.title}</strong>
                      <span>{entry.detail}</span>
                    </div>
                    <time dateTime={entry.at} title={formatDate(entry.at, 'medium', locale)}>
                      {formatClock(entry.at, locale)}
                    </time>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
