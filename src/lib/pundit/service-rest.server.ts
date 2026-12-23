function serviceConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service configuration is missing.");
  return { url, key };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** PostgREST rejects a bulk insert whose rows do not share the same keys
 *  (PGRST102). Optional fields that are `undefined` vanish from JSON, so rows
 *  drift apart. Give every row the union of keys, with explicit nulls, before
 *  serialising. Non-array bodies and arrays of non-objects pass through. */
export function uniformRows(body: unknown): unknown {
  if (!Array.isArray(body) || !body.length || !body.every(isPlainObject)) return body;
  const keys = [...new Set(body.flatMap((row) => Object.keys(row)))];
  return body.map((row) =>
    Object.fromEntries(keys.map((key) => [key, row[key] === undefined ? null : row[key]])),
  );
}

type ServiceRequest = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  prefer?: string;
  range?: { from: number; to: number };
  timeoutMs?: number;
  signal?: AbortSignal;
};

async function request(path: string, init: ServiceRequest) {
  const { url, key } = serviceConfig();
  const timer = AbortSignal.timeout(init.timeoutMs ?? 30_000);
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method: init.method ?? "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init.prefer ? { Prefer: init.prefer } : {}),
      ...(init.range ? { Range: `${init.range.from}-${init.range.to}` } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(uniformRows(init.body)),
    signal: init.signal ? AbortSignal.any([init.signal, timer]) : timer,
  });
  if (!response.ok) {
    throw new Error(
      `Supabase service ${response.status}: ${(await response.text()).slice(0, 300)}`,
    );
  }
  const text = await response.text();
  return { data: text ? JSON.parse(text) : null, range: response.headers.get("Content-Range") };
}

export async function serviceRest<T>(path: string, init: ServiceRequest = {}): Promise<T> {
  return (await request(path, init)).data as T;
}

type ReadOptions = {
  /** All key columns must be selected. They also disambiguate ties in order. */
  key?: string | string[];
  take?: number;
};

/** A short page can be a server cap. Only the exact count establishes the
 * end. Stable keys catch overlaps, and all pages share one deadline. */
export async function serviceRestAll<T>(path: string, options: ReadOptions = {}): Promise<T[]> {
  const keys = [options.key ?? "id"].flat();
  const take = options.take ?? Infinity;
  const [table, query] = path.split("?");
  const params = new URLSearchParams(query);
  const order = params.get("order")?.split(",") ?? [];
  for (const key of keys) {
    if (!order.some((term) => term.split(".")[0] === key)) order.push(key + ".asc");
  }
  params.set("order", order.join(","));
  const orderedPath = table + "?" + params;
  const rows: T[] = [];
  const seen = new Set<string>();
  const signal = AbortSignal.timeout(30_000);
  let total: number | undefined;
  const incomplete = () => new Error("Incomplete service read for " + table);
  if (
    params.has("limit") ||
    params.has("offset") ||
    !keys.length ||
    (take !== Infinity && (!Number.isSafeInteger(take) || take < 1))
  )
    throw incomplete();

  do {
    const from = rows.length;
    const to = Math.min(from + 1000, take, total ?? Infinity) - 1;
    const { data, range } = await request(orderedPath, {
      range: { from, to },
      prefer: "count=exact",
      signal,
    });
    if (!Array.isArray(data)) throw incomplete();
    if (from === 0 && data.length === 0 && range === "*/0") return rows;
    const match = /^(\d+)-(\d+)\/(\d+)$/.exec(range ?? "");
    if (!match || !data.length) throw incomplete();
    const count = Number(match[3]);
    const end = Number(match[2]);
    if (
      !Number.isSafeInteger(count) ||
      (total !== undefined && total !== count) ||
      Number(match[1]) !== from ||
      end !== from + data.length - 1 ||
      end > to ||
      end >= count
    )
      throw incomplete();
    total = count;
    for (const row of data) {
      const values = keys.map((key) => row?.[key]);
      if (!values.every((v) => (typeof v === "string" && v !== "") || Number.isSafeInteger(v))) {
        throw incomplete();
      }
      const id = JSON.stringify(values);
      if (seen.has(id)) throw incomplete();
      seen.add(id);
      rows.push(row);
    }
  } while (rows.length < Math.min(take, total));
  return rows;
}

export async function serviceRpc<T>(
  name: string,
  body: Record<string, unknown>,
  timeoutMs = 30_000,
): Promise<T> {
  const { url, key } = serviceConfig();
  const response = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(name)}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Supabase RPC ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}
