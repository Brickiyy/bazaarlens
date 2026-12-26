import type { Election } from '@/lib/events';

export function MayorBanner({ election, configError }: { election: Election; configError: string | null }) {
  const { mayor, minister } = election;
  return (
    <div className="mayor">
      {mayor ? (
        <>
          <span>
            Mayor <b>{mayor.name}</b>:{' '}
            {mayor.perks.map((p, i) => (
              <span key={p.name} className="perk" title={p.description}>{p.name}{i < mayor.perks.length - 1 ? ', ' : ''}</span>
            ))}
          </span>
          {minister && (
            <span>
              {' '}· Minister <b>{minister.name}</b>: <span className="perk" title={minister.perk.description}>{minister.perk.name}</span>
            </span>
          )}
        </>
      ) : (
        <span className="muted">Mayor: not fetched yet</span>
      )}
      {configError && <span className="bad"> · {configError}</span>}
    </div>
  );
}
