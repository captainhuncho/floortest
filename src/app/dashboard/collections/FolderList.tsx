/** The folders on Collections: a grid of covers, two a row on phones, three on a tablet, up to five on a laptop. */
export function FolderList({ items, label, empty }: { items: { key: string; node: React.ReactNode }[]; /** The list's spoken name. */ label: string; /** Shown when there is nothing here at all. */ empty: React.ReactNode }) {
  if (!items.length) return <p className="text-[13px] text-mute">{empty}</p>;
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-x-3.5 gap-y-5 md:grid-cols-3 md:gap-x-[18px] md:gap-y-[22px] lg:grid-cols-4 xl:grid-cols-5">
      {items.map((i) => (
        <li key={i.key} className="min-w-0">
          {i.node}
        </li>
      ))}
    </ul>
  );
}
