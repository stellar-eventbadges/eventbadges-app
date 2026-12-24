import { createHash } from 'node:crypto';

/**
 * A test-only reference implementation of the tree rule in
 * `eventbadges-contracts/docs/claim-codes.md`, written independently of
 * `src/lib/merkle.ts` on node's own SHA-256. Render and unit tests compare the
 * app's builder against this; `src/lib/merkle.test.ts` also pins it against
 * fixed vectors computed with .NET's SHA-256.
 */

const hashHex = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** The leaf hash a claim presents for one attendee's code. */
export function referenceLeaf(codeHex: string): string {
  return hashHex(Buffer.from(codeHex, 'hex'));
}

/** The tree's leaf node for a leaf hash: tag byte `00`, then the hash. */
export function referenceLeafNode(leafHashHex: string): string {
  return hashHex(Buffer.from(`00${leafHashHex}`, 'hex'));
}

/** An inner node: tag byte `01`, then the sorted pair. */
function referenceNode(a: string, b: string): string {
  const [low, high] = a <= b ? [a, b] : [b, a];
  return hashHex(Buffer.from(`01${low}${high}`, 'hex'));
}

/** The committed root over the leaf hashes, one level at a time. */
export function referenceRoot(leavesHex: readonly string[]): string {
  let level = leavesHex.map(referenceLeafNode);
  while (level.length > 1) {
    const next: string[] = [];
    for (let index = 0; index < level.length; index += 2) {
      const left = level[index];
      const right = index + 1 < level.length ? level[index + 1] : left;
      next.push(referenceNode(left, right));
    }
    level = next;
  }
  return level[0];
}

/** The proof for one leaf: the sibling at each level, bottom up. */
export function referenceProof(leavesHex: readonly string[], leafIndex: number): string[] {
  const proof: string[] = [];
  let level = leavesHex.map(referenceLeafNode);
  let index = leafIndex;
  while (level.length > 1) {
    const sibling = index ^ 1;
    proof.push(sibling < level.length ? level[sibling] : level[index]);
    const next: string[] = [];
    for (let pairIndex = 0; pairIndex < level.length; pairIndex += 2) {
      const left = level[pairIndex];
      const right = pairIndex + 1 < level.length ? level[pairIndex + 1] : left;
      next.push(referenceNode(left, right));
    }
    level = next;
    index >>= 1;
  }
  return proof;
}

/** Folds a leaf hash and its proof up to a root, as the contract does. */
export function foldProof(leafHex: string, proofHex: readonly string[]): string {
  let node = referenceLeafNode(leafHex);
  for (const sibling of proofHex) {
    node = referenceNode(node, sibling);
  }
  return node;
}
