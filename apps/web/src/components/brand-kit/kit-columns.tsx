/** The parts of the **Brand kit** on the left and the preview on the right; below on a phone. */
export function KitColumns({
  header,
  preview,
  children,
}: {
  header: React.ReactNode;
  preview: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-x-14 gap-y-2 lg:grid-cols-[minmax(0,1fr)_24.5rem]">
      <div className="flex min-w-0 flex-col">
        <div className="pb-6">{header}</div>
        {children}
      </div>
      <aside className="min-w-0 max-lg:border-t max-lg:pt-5 lg:sticky lg:top-20 lg:self-start">
        {preview}
      </aside>
    </div>
  );
}

/** For the main area around `KitColumns`. */
export const KIT_WIDTH = "max-w-270 sm:py-10";
