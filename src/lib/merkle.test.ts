import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { bytesToHex, hexToBytes } from './claimCode';
import { buildMerkleTree, merkleLeaf, merklePair, sha256Bytes } from './merkle';
import { foldProof, referenceProof, referenceRoot } from '../test/merkleReference';

const nodeHash = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** `SHA-256(32 x seed)` — the leaf hash for a synthetic claim code. */
function leafBytes(seed: number): Uint8Array<ArrayBuffer> {
  const filled = new Uint8Array(32).fill(seed);
  return new Uint8Array(createHash('sha256').update(filled).digest());
}

// Fixed vectors computed independently of this module with .NET's SHA-256 via
// PowerShell — a different language and implementation of the same formula —
// for the synthetic seeds 0x11, 0x22, 0x33, 0x44.
const VECTORS = {
  h11: '02d449a31fbb267c8f352e9968a79e3e5fc95c1bbeaa502fd6454ebde5a4bedc',
  h22: '9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4',
  h33: 'deb0e38ced1e41de6f92e70e80c418d2d356afaaa99e26f5939dbc7d3ef4772a',
  h44: 'bb391415c05e39d77ca17381d3be3f7d0cd5e5332e5a579311adaa0aa62106e9',
  l11: '1504b9ac9954fda9917ab6af6144ce93ea3abffff0bbb51b8aa8634e7c8c650a',
  l22: '1214f873d7f252efddad8f00ce998419b1c5c89e2eedb68f6479116812c0e390',
  l33: '3f08638dd59ccce08688fb32b120d8f4558bcdb0964d03107f2c018e01a88b2c',
  l44: '3684127844b1fbe64d3555e250c33d2cbe79d22239a220e0de1796d9b7eed8f0',
  p12: '40023d415d3964d39316f8bc0e204ec0a8750e54c92cea198fbeb71658fd148e',
  p34: 'bbf3e0892dd58efa9ad4674996b047006f3a0f558a1fac57e9aeff98b909a5d8',
  p33: 'fa913afe755519acfde0f45641c26db917fb28a3c08fe6c80d7ef29dbf95b196',
  root3: '24bcf693247544211bb3688cfccfb6aeeb6f0ed8fdd03febd9e1c1c023cddc43',
  root4: '5607b452614e53fee7ab9f770902ba12d702f3c42270c085f5229b409aaf6996',
} as const;

describe('buildMerkleTree', () => {
  it('gives a one-leaf tree its leaf node as the root and an empty proof', async () => {
    const leaf = leafBytes(0x11);
    const tree = await buildMerkleTree([leaf]);
    expect(bytesToHex(tree.root)).toBe(VECTORS.l11);
    expect(tree.proofs).toHaveLength(1);
    expect(tree.proofs[0]).toEqual([]);
  });

  it('matches fixed .NET vectors for three leaves, including the odd self-pair', async () => {
    const leaves = [leafBytes(0x11), leafBytes(0x22), leafBytes(0x33)];
    expect(bytesToHex(leaves[0])).toBe(VECTORS.h11);
    expect(bytesToHex(leaves[1])).toBe(VECTORS.h22);
    expect(bytesToHex(leaves[2])).toBe(VECTORS.h33);

    const tree = await buildMerkleTree(leaves);
    expect(bytesToHex(tree.root)).toBe(VECTORS.root3);
    expect(tree.proofs.map((proof) => proof.map(bytesToHex))).toEqual([
      [VECTORS.l22, VECTORS.p33],
      [VECTORS.l11, VECTORS.p33],
      [VECTORS.l33, VECTORS.p12],
    ]);
  });

  it('matches fixed .NET vectors for four leaves', async () => {
    const leaves = [leafBytes(0x11), leafBytes(0x22), leafBytes(0x33), leafBytes(0x44)];
    expect(bytesToHex(leaves[3])).toBe(VECTORS.h44);
    const tree = await buildMerkleTree(leaves);
    expect(bytesToHex(tree.root)).toBe(VECTORS.root4);
    expect(tree.proofs.map((proof) => proof.map(bytesToHex))).toEqual([
      [VECTORS.l22, VECTORS.p34],
      [VECTORS.l11, VECTORS.p34],
      [VECTORS.l44, VECTORS.p12],
      [VECTORS.l33, VECTORS.p12],
    ]);
  });

  it('agrees with an independently written reference for sizes 1 through 9', async () => {
    for (let size = 1; size <= 9; size += 1) {
      const leaves = Array.from({ length: size }, (_, index) => leafBytes(index + 1));
      const hexLeaves = leaves.map(bytesToHex);
      const tree = await buildMerkleTree(leaves);

      expect(bytesToHex(tree.root)).toBe(referenceRoot(hexLeaves));
      tree.proofs.forEach((proof, index) => {
        const proofHex = proof.map(bytesToHex);
        expect(proofHex).toEqual(referenceProof(hexLeaves, index));
        // Every proof must fold back to the committed root.
        expect(foldProof(hexLeaves[index], proofHex)).toBe(bytesToHex(tree.root));
      });
    }
  });

  it('builds the contract’s maximum tree within the proof-depth bound', async () => {
    const size = 10_000;
    const leaves = Array.from({ length: size }, (_, index) => leafBytes(index % 251));
    const tree = await buildMerkleTree(leaves);

    expect(tree.proofs).toHaveLength(size);
    expect(Math.max(...tree.proofs.map((proof) => proof.length))).toBe(14);
    expect(bytesToHex(tree.root)).toBe(referenceRoot(leaves.map(bytesToHex)));
  });

  it('never publishes a value that a claim could present', async () => {
    const leafHashes = [0x11, 0x22, 0x33, 0x44].map(leafBytes);
    const tree = await buildMerkleTree(leafHashes);
    const presentable = new Set(leafHashes.map(bytesToHex));
    for (const node of tree.proofs.flat()) {
      expect(presentable.has(bytesToHex(node))).toBe(false);
    }
  });

  it('refuses an empty tree', async () => {
    await expect(buildMerkleTree([])).rejects.toThrow('at least one leaf');
  });
});

describe('merklePair', () => {
  it('hashes the same pair the same way whichever side is offered first', async () => {
    const a = await merkleLeaf(leafBytes(0x11));
    const b = await merkleLeaf(leafBytes(0x22));
    expect(bytesToHex(await merklePair(a, b))).toBe(VECTORS.p12);
    expect(bytesToHex(await merklePair(b, a))).toBe(VECTORS.p12);
  });
});

describe('sha256Bytes', () => {
  it('hashes the concatenation of its parts', async () => {
    const first = hexToBytes('ab'.repeat(32));
    const second = hexToBytes('cd'.repeat(16));
    const concatenated = new Uint8Array([...first, ...second]);
    expect(bytesToHex(await sha256Bytes([first, second]))).toBe(
      nodeHash(concatenated),
    );
  });
});
