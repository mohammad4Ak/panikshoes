const assert = require('node:assert/strict')

function identifier(value) {
  assert.match(value, /^[A-Za-z_][A-Za-z0-9_]*$/)
  return '"' + value + '"'
}

const literal = value => "'" + value.replace(/'/g, "''") + "'"

async function retypeClonedEnums(source, schema) {
  assert.match(schema, /^test_(?:order_print|product_price_bulk|product_code|warehouse_import|shipments)_[a-f0-9]{16}$/)
  const scope = identifier(schema)
  const columns = await source.$queryRaw`
    SELECT c.table_name, c.column_name, c.udt_name, c.column_default
    FROM information_schema.columns c
    JOIN pg_type t ON t.typname = c.udt_name
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE c.table_schema = ${schema} AND n.nspname = 'public' AND t.typtype = 'e'
  `
  const types = new Set(columns.map(column => column.udt_name))
  const labels = await source.$queryRaw`
    SELECT t.typname AS name, e.enumlabel AS label
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' ORDER BY t.typname, e.enumsortorder
  `
  const checks = await source.$queryRaw`
    SELECT r.relname AS table_name, c.conname AS name, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = r.relnamespace
    WHERE n.nspname = ${schema} AND c.contype = 'c'
  `

  // LIKE INCLUDING ALL copies checks with their casts still bound to public enums.
  const rechecks = []
  for (const check of checks) {
    const definition = check.definition.replace(/::(?:(?:public|"public")\.)?("[A-Za-z_]\w*"|[A-Za-z_]\w*)/g, (cast, name) => {
      const type = name.replaceAll('"', '')
      return types.has(type) ? '::' + scope + '.' + identifier(type) : cast
    })
    if (definition === check.definition) continue
    const table = scope + '.' + identifier(check.table_name)
    const constraint = identifier(check.name)
    await source.$executeRawUnsafe('ALTER TABLE ' + table + ' DROP CONSTRAINT ' + constraint)
    rechecks.push({ table, constraint, definition })
  }
  for (const name of types) {
    const values = labels.filter(value => value.name === name).map(value => literal(value.label))
    assert.ok(values.length)
    await source.$executeRawUnsafe('CREATE TYPE ' + scope + '.' + identifier(name) + ' AS ENUM (' + values.join(',') + ')')
  }
  for (const column of columns) {
    const table = scope + '.' + identifier(column.table_name)
    const name = identifier(column.column_name)
    const type = scope + '.' + identifier(column.udt_name)
    await source.$executeRawUnsafe('ALTER TABLE ' + table + ' ALTER COLUMN ' + name + ' DROP DEFAULT')
    await source.$executeRawUnsafe('ALTER TABLE ' + table + ' ALTER COLUMN ' + name + ' TYPE ' + type + ' USING ' + name + '::text::' + type)
    if (column.column_default) {
      const value = /^'((?:[^']|'')*)'::/.exec(column.column_default)?.[1]?.replaceAll("''", "'")
      assert.ok(labels.some(label => label.name === column.udt_name && label.label === value))
      await source.$executeRawUnsafe('ALTER TABLE ' + table + ' ALTER COLUMN ' + name + ' SET DEFAULT ' + literal(value) + '::' + type)
    }
  }
  for (const { table, constraint, definition } of rechecks) {
    await source.$executeRawUnsafe('ALTER TABLE ' + table + ' ADD CONSTRAINT ' + constraint + ' ' + definition)
  }
}

module.exports = { retypeClonedEnums }
