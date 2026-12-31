// Only pages from the same journal position can establish a unique project.
export function projectLookup(title, id) {
  const rows = new Map();
  let seq, total;
  return (position, page) => {
    if (seq !== position || page.total !== total) {
      rows.clear();
      seq = position;
      total = page.total;
    }
    page.items.forEach((project, index) => rows.set(page.offset + index, project));
    if (rows.size !== total) return false;
    const matches = [...rows.values()].filter(p => p.title === title && !p.isArchived && !p.isDone);
    return matches.length === 1 && matches[0].id === id;
  };
}
