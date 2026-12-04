// Derive portable field names, enum literals, tuple lengths and required array-item
// fields from the same TypeScript definitions used by the visual editors.
import ts from 'typescript';
import { writeFileSync } from 'node:fs';
const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, '.');
const program = ts.createProgram(parsed.fileNames, parsed.options);
const checker = program.getTypeChecker();
const types = {
  dimension: 'TerrainParams',
  ore: 'OreDef',
  vegetation: 'VegetationDef',
  spawn: 'SpawnRule',
  structure: 'StructureDef',
  structure_set: 'StructureSetDef',
  piece: 'PieceDef',
  pool: 'PoolDef',
};
function schema(t) {
  // JSON nativo verbatim (surface rules, density functions): qualquer valor.
  if (t.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) return {};
  if (t.flags & ts.TypeFlags.Boolean) return { type: 'boolean' };
  if (t.isUnion()) {
    const parts = t.types.filter((x) => !(x.flags & ts.TypeFlags.Undefined));
    if (parts.length === 1) return schema(parts[0]);
    if (parts.every((x) => x.isStringLiteral())) return { enum: parts.map((x) => x.value) };
    return { anyOf: parts.map(schema) };
  }
  if (t.isStringLiteral()) return { const: t.value };
  for (const [name, flag] of Object.entries({ string: 'String', number: 'Number', null: 'Null' })) {
    if (t.flags & ts.TypeFlags[flag]) return { type: name };
  }
  if (checker.isTupleType(t)) {
    const items = checker.getTypeArguments(t).map(schema);
    return { type: 'array', items, minItems: items.length, maxItems: items.length };
  }
  if (checker.isArrayType(t))
    return { type: 'array', items: schema(checker.getTypeArguments(t)[0]), maxItems: 256 };
  const properties = {},
    required = [];
  for (const p of t.getProperties()) {
    properties[p.name] = schema(checker.getTypeOfSymbol(p));
    if (!(p.flags & ts.SymbolFlags.Optional)) required.push(p.name);
  }
  return { type: 'object', properties, additionalProperties: false, ...(required.length ? { required } : {}) };
}
const result = {};
for (const [kind, name] of Object.entries(types)) {
  const node = program
    .getSourceFiles()
    .filter((f) => !f.isDeclarationFile)
    .flatMap((f) => f.statements)
    .find((s) => ts.isInterfaceDeclaration(s) && s.name.text === name);
  result[kind] = schema(checker.getTypeAtLocation(node));
}
writeFileSync('packages/project-core/src/blueprint-fields.json', JSON.stringify(result, null, 2) + '\n');
