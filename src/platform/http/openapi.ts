type IO = 'input' | 'output'

type JSONSchema = Record<string, unknown>

// Standard JSON Schema (https://standardschema.dev), implemented by zod v4.2+
type Schema = {
  '~standard': {
    jsonSchema: Record<IO, (options: { target: string }) => JSONSchema>
  }
}

type Validations = Partial<
  Record<
    'param' | 'query' | 'header' | 'cookie' | 'form' | 'json' | 'response',
    unknown
  >
>

type Route = { method: string; path: string; handler: unknown }

const parameterIn = {
  param: 'path',
  query: 'query',
  header: 'header',
  cookie: 'cookie',
} as const

const isSchema = (value: unknown): value is Schema =>
  typeof value === 'object' &&
  value !== null &&
  '~standard' in value &&
  'jsonSchema' in (value as { '~standard': object })['~standard']

// OpenAPI 3.1+ uses JSON Schema draft 2020-12
const toJSONSchema = (schema: Schema, io: IO) => {
  const { $schema: _, ...jsonSchema } = schema['~standard'].jsonSchema[io]({
    target: 'draft-2020-12',
  })

  return jsonSchema
}

const toParameters = (target: keyof typeof parameterIn, schema: unknown) => {
  if (!isSchema(schema)) {
    return []
  }

  const { properties = {}, required = [] } = toJSONSchema(schema, 'input') as {
    properties?: Record<string, unknown>
    required?: string[]
  }

  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: parameterIn[target],
    required: target === 'param' || required.includes(name),
    schema: property,
  }))
}

const toOperation = ({
  param,
  query,
  header,
  cookie,
  form,
  json,
  response,
}: Validations) => {
  const body = json ?? form
  const hasRequest = [param, query, header, cookie, form, json].some(
    v => v !== undefined,
  )
  const responses: Record<string, unknown> = {
    200: isSchema(response)
      ? {
          description: 'OK',
          content: {
            'application/json': { schema: toJSONSchema(response, 'output') },
          },
        }
      : { description: 'OK' },
  }

  if (hasRequest) {
    responses[400] = { description: 'Validation failed' }
  }

  if (response !== undefined) {
    responses[500] = { description: 'Response validation failed' }
  }

  return {
    parameters: [
      ...toParameters('param', param),
      ...toParameters('query', query),
      ...toParameters('header', header),
      ...toParameters('cookie', cookie),
    ],
    ...(isSchema(body) && {
      requestBody: {
        required: true,
        content: {
          [form !== undefined && json === undefined
            ? 'multipart/form-data'
            : 'application/json']: { schema: toJSONSchema(body, 'input') },
        },
      },
    }),
    responses,
  }
}

export const createOpenAPIDocument = (
  app: { routes: Route[] },
  info: { title: string; version: string },
) => {
  const paths: Record<string, Record<string, unknown>> = {}

  for (const route of app.routes) {
    const validations = (route.handler as { validations?: Validations })
      .validations

    if (!validations) {
      continue
    }

    const path = route.path.replace(/:(\w+)/g, '{$1}')

    paths[path] = {
      ...paths[path],
      [route.method.toLowerCase()]: toOperation(validations),
    }
  }

  return {
    openapi: '3.2.0',
    info,
    paths,
  }
}
