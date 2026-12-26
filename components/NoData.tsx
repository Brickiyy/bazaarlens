export function NoData() {
  return (
    <div className="card">
      <h2>No data yet</h2>
      <p>
        The poller hasn&apos;t stored a snapshot yet. Run <code>npm run dev</code> (starts poller + web) or <code>npm run poller</code> in a
        separate terminal, then wait about a minute.
      </p>
    </div>
  );
}
