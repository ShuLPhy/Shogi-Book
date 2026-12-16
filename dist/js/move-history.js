const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function graphReader(book) {
  if (!book || !book.nodes || typeof book.root !== 'string' || !own(book.nodes, book.root)) {
    throw new Error('定跡の開始局面が見つかりません。');
  }
  const cached = new Map();
  function outgoing(key) {
    if (!cached.has(key)) {
      const source = book.edges?.[key];
      const edges = Array.isArray(source) ? source.filter(edge => edge
        && typeof edge.usi === 'string' && edge.usi.length
        && typeof edge.to === 'string' && own(book.nodes, edge.to)) : [];
      // Return detached records; the history is a view, not another way to edit the book.
      cached.set(key, edges.map(edge => ({ usi: edge.usi, to: edge.to })));
    }
    return cached.get(key);
  }
  function validPrefix(path) {
    const result = [book.root];
    if (!Array.isArray(path) || path[0] !== book.root) return result;
    for (let index = 1; index < path.length; index++) {
      const key = path[index];
      if (typeof key !== 'string' || !own(book.nodes, key)
          || !outgoing(result.at(-1)).some(edge => edge.to === key)) break;
      result.push(key);
    }
    return result;
  }
  return { outgoing, validPrefix };
}

/**
 * Show the selected route to the current position, followed by the first
 * registered continuation at each subsequent position. Past routes are retained
 * exactly, including their approach to a transposition and any deliberate loops.
 *
 * Row zero is the starting position. A branch marker on row i chooses an
 * alternative to move i, so its options leave keys[i - 1]. Store one shared keys
 * array instead of a full path on every row; historyPathAt provides click targets.
 *
 * Automatic continuation includes one move returning to an already displayed
 * position and then stops. cycle identifies that closing row and its target.
 */
export function buildMoveHistory(book, path) {
  const { outgoing, validPrefix } = graphReader(book);
  const keys = validPrefix(path);
  const currentIndex = keys.length - 1;
  const rows = [];
  const seen = new Map();
  let cycle = null;

  function appendRow(index) {
    const key = keys[index];
    const from = index ? keys[index - 1] : null;
    const branchOptions = index ? outgoing(from) : [];
    const edge = index ? branchOptions.find(candidate => candidate.to === key) : null;
    const loopTo = seen.has(key) ? seen.get(key) : null;
    rows.push({
      index,
      key,
      from,
      edge,
      previousUSI: index > 1 ? rows[index - 1].edge.usi : null,
      branchOptions,
      isBranch: branchOptions.length > 1,
      isCurrent: index === currentIndex,
      isFuture: index > currentIndex,
      loopTo,
    });
    if (!seen.has(key)) seen.set(key, index);
    return loopTo;
  }

  for (let index = 0; index < keys.length; index++) appendRow(index);
  for (;;) {
    const edge = outgoing(keys.at(-1))[0];
    if (!edge) break;
    keys.push(edge.to);
    const index = keys.length - 1;
    const loopTo = appendRow(index);
    if (loopTo !== null) {
      cycle = { index, toIndex: loopTo, key: edge.to };
      break;
    }
  }

  return { keys, rows, currentIndex, cycle };
}

/** Return the exact route to a row, including the selected side of each merge. */
export function historyPathAt(history, index) {
  if (!history || !Array.isArray(history.keys) || !Number.isInteger(index)
      || index < 0 || index >= history.keys.length) {
    throw new Error('指定された手順が見つかりません。');
  }
  return history.keys.slice(0, index + 1);
}

/**
 * Select an alternative move at a marked row without mutating the book.
 * The caller can promote the chosen edge to first priority and navigate here.
 * Ending at the selected move makes a change to a past fork unambiguous.
 */
export function historyBranchPath(book, history, index, usi) {
  if (!Number.isInteger(index) || index < 1) {
    throw new Error('開始局面の手順は切り替えられません。');
  }
  // Check the target row before taking its predecessor's prefix.
  historyPathAt(history, index);
  const prefix = historyPathAt(history, index - 1);
  const { outgoing, validPrefix } = graphReader(book);
  const valid = validPrefix(prefix);
  if (valid.length !== prefix.length || valid.some((key, i) => key !== prefix[i])) {
    throw new Error('手順が変更されています。もう一度選択してください。');
  }
  const edge = outgoing(prefix.at(-1)).find(candidate => candidate.usi === usi);
  if (!edge) throw new Error('選択した指し手が見つかりません。');
  return [...prefix, edge.to];
}
