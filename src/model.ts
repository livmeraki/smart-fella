export type Building = { id: string; name: string; floors: number; bounds: [number, number, number, number]; path: string; pin: [number, number]; aliases: string[] }
export type Campus = { source: string; drawing: string; demo: boolean; imageLimit: number; buildings: Building[] }
export const colors = ['green', 'yellow', 'red'] as const
export type Color = typeof colors[number]
export type Report = { day: string; counts: Record<Color, number>; total: number; status: Color | 'mixed' | 'none' }
export type Point = { x: number; y: number }
export type FacilityType = 'restroom' | 'water'
export type Pin = Point & { id: string; building: string; floor: number; label: string; type: FacilityType; verified: 0 | 1; demo: 0 | 1; state: 'published' | 'draft'; source?: string; note?: string; revision: number; report: Report }
export type Floor = { version: number; day: string; plan: string | null; pins: Pin[] }
export const statusText = { green: 'No unpleasant smell', yellow: 'Slight smell', red: 'Strong unpleasant smell', mixed: 'Mixed reports', none: 'No reports yet' }
export const facilityText = { restroom: 'Restroom', water: 'Water dispenser' }
export const verificationText = (pin: Pick<Pin, 'demo' | 'verified'>) => pin.demo ? 'Demo location' : pin.verified ? 'Verified on site' : 'Approximate · pending on-site verification'
export const floorUrl = (building: string, floor: number, staff = false) => `${staff ? '/staff/editor' : '/floor'}?building=${building}&floor=${floor}`

export async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const result = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await result.json()
  if (!result.ok) throw new Error(data.error ?? 'Request failed.')
  return data as T
}
