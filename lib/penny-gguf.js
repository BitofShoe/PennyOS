'use strict';

// Minimal GGUF header reader. It reads just enough metadata to describe a model
// (architecture, trained context, layers, experts, pooling) without loading tensors.

const fs = require('node:fs');
const path = require('node:path');
const { samplingInFile } = require('./penny-sampling');
const { levelsInTemplate } = require('./penny-thinking');

const GGUF_MAGIC = 0x46554747; // "GGUF" little endian
const MAX_HEADER_BYTES = 48 * 1024 * 1024;
const FIRST_CHUNK_BYTES = 256 * 1024;
const SCALAR_BYTES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
const TYPE_STRING = 8;
const TYPE_ARRAY = 9;

class NeedMoreBytes extends Error {}

function createCursor(buffer) {
  let offset = 0;
  const need = (bytes) => {
    if (offset + bytes > buffer.length) throw new NeedMoreBytes();
  };
  const u32 = () => { need(4); const v = buffer.readUInt32LE(offset); offset += 4; return v; };
  const u64 = () => { need(8); const v = Number(buffer.readBigUInt64LE(offset)); offset += 8; return v; };
  const skip = (bytes) => { need(bytes); offset += bytes; };
  const string = () => {
    const length = u64();
    need(length);
    const v = buffer.toString('utf8', offset, offset + length);
    offset += length;
    return v;
  };
  const scalar = (type) => {
    need(SCALAR_BYTES[type]);
    const at = offset;
    offset += SCALAR_BYTES[type];
    switch (type) {
      case 0: return buffer.readUInt8(at);
      case 1: return buffer.readInt8(at);
      case 2: return buffer.readUInt16LE(at);
      case 3: return buffer.readInt16LE(at);
      case 4: return buffer.readUInt32LE(at);
      case 5: return buffer.readInt32LE(at);
      case 6: return buffer.readFloatLE(at);
      case 7: return buffer.readUInt8(at) !== 0;
      case 10: return Number(buffer.readBigUInt64LE(at));
      case 11: return Number(buffer.readBigInt64LE(at));
      default: return buffer.readDoubleLE(at);
    }
  };
  const value = (type) => {
    if (type === TYPE_STRING) return string();
    if (type === TYPE_ARRAY) {
      const itemType = u32();
      const count = u64();
      if (itemType === TYPE_STRING) {
        for (let i = 0; i < count; i += 1) skip(u64());
      } else if (SCALAR_BYTES[itemType]) {
        skip(SCALAR_BYTES[itemType] * count);
      } else {
        throw new Error('Unsupported GGUF array type.');
      }
      return { arrayLength: count };
    }
    if (!SCALAR_BYTES[type]) throw new Error('Unsupported GGUF value type.');
    return scalar(type);
  };
  return { u32, u64, string, value };
}

function parseGgufMetadata(buffer) {
  const cursor = createCursor(buffer);
  if (cursor.u32() !== GGUF_MAGIC) throw new Error('Not a GGUF file.');
  const version = cursor.u32();
  if (version < 2) throw new Error('Unsupported GGUF version.');
  cursor.u64();
  const entries = cursor.u64();
  const metadata = {};
  for (let i = 0; i < entries; i += 1) {
    const key = cursor.string();
    metadata[key] = cursor.value(cursor.u32());
  }
  return metadata;
}

function readGgufMetadata(filePath, { fsModule = fs } = {}) {
  const fd = fsModule.openSync(filePath, 'r');
  try {
    const size = fsModule.fstatSync(fd).size;
    for (let bytes = Math.min(size, FIRST_CHUNK_BYTES); ; bytes = Math.min(size, bytes * 8)) {
      const buffer = Buffer.alloc(bytes);
      fsModule.readSync(fd, buffer, 0, bytes, 0);
      try {
        return parseGgufMetadata(buffer);
      } catch (error) {
        if (!(error instanceof NeedMoreBytes) || bytes >= size || bytes >= MAX_HEADER_BYTES) throw error;
      }
    }
  } finally {
    fsModule.closeSync(fd);
  }
}

function draftKindOf(architecture = '', stem = '') {
  const text = `${architecture} ${stem}`.toLowerCase();
  if (/dflash/.test(text)) return 'draft-dflash';
  if (/eagle-?3/.test(text)) return 'draft-eagle3';
  if (/(^|[-_. ])(mtp|assistant)([-_. ]|$)/.test(text)) return 'draft-mtp';
  return '';
}

function describeGguf(filePath, options = {}) {
  const metadata = readGgufMetadata(filePath, options);
  const architecture = String(metadata['general.architecture'] || '');
  const field = (name) => metadata[`${architecture}.${name}`];
  const template = String(metadata['tokenizer.chat_template'] || '');
  const stem = path.basename(filePath).toLowerCase();
  return {
    architecture,
    name: String(metadata['general.name'] || ''),
    contextLength: Number(field('context_length')) || 0,
    layers: Number(field('block_count')) || 0,
    experts: Number(field('expert_count')) || 0,
    isProjector: architecture === 'clip' || stem.includes('mmproj'),
    isEmbedding: field('pooling_type') !== undefined || /(^|[-_])embed/.test(stem) || stem.includes('embedding'),
    // Speculative decoding: some models ship their own small "guess ahead" layers,
    // others use a separate companion file.
    draftLayers: Number(field('nextn_predict_layers')) || 0,
    tokenizer: String(metadata['tokenizer.ggml.pre'] || ''),
    draftKind: draftKindOf(architecture, stem),
    supportsTools: /\btools\b/.test(template),
    // Some models take a thinking level by name instead of a length limit.
    thinkingLevels: levelsInTemplate(template),
    sampling: samplingInFile(metadata),
    supportsThinking: /enable_thinking|reasoning_effort|<think>|thinking/.test(template),
  };
}

module.exports = { describeGguf, parseGgufMetadata, readGgufMetadata };
