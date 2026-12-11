export function Steps({ items }: { items: string[] }) {
  return (
    <ol className="steps">
      {items.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ol>
  );
}
