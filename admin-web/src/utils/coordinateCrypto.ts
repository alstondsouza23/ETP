/**
 * Cryptographic Coordinate Resolver using HMAC-SHA256 with key '67'
 *
 * Algorithm per disaster management specifications:
 * 1. Takes the 10-digit encrypted phone code (e.g. '5689629846').
 * 2. Obtains candidate coordinate pairs in format: `${lat.toFixed(4)},${lng.toFixed(4)}`.
 * 3. Applies HMAC-SHA256 using key '67'.
 * 4. Takes the first 16 hex characters, converts to BigInt and applies modulo 10^10.
 * 5. Matches against the 10-digit code to recover the exact latitude and longitude.
 */

export interface DecryptedCoordinates {
  lat: number
  lng: number
  locationName: string
  verified: boolean
  hashSnippet?: string
}

// Pure TypeScript Synchronous SHA-256 implementation (works in browser and node without async)
function sha256(ascii: string): string {
  function rightRotate(value: number, amount: number): number {
    return (value >>> amount) | (value << (32 - amount))
  }
  const maxWord = Math.pow(2, 32)
  let i = 0
  let j = 0
  let result = ''

  const words: number[] = []
  const asciiBitLength = ascii.length * 8

  const hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]

  let composite = ascii + '\x80'
  while (composite.length % 64 - 56) composite += '\x00'
  for (i = 0; i < composite.length; i++) {
    j = composite.charCodeAt(i)
    words[i >> 2] |= j << ((3 - (i % 4)) * 8)
  }
  words[words.length] = (asciiBitLength / maxWord) | 0
  words[words.length] = asciiBitLength | 0

  for (j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16))
    const oldHash = hash.slice(0)

    for (i = 0; i < 64; i++) {
      const w15 = w[i - 15]!
      const w2 = w[i - 2]!
      const a = hash[0]!
      const e = hash[4]!
      const s1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)
      const ch = (e & hash[5]!) ^ (~e & hash[6]!)
      const temp1 =
        hash[7]! +
        s1 +
        ch +
        k[i]! +
        (w[i] =
          i < 16
            ? w[i]!
            : (w[i - 16]! +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7]! +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0)
      const s0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)
      const maj = (a & hash[1]!) ^ (a & hash[2]!) ^ (hash[1]! & hash[2]!)
      const temp2 = s0 + maj

      hash[7] = hash[6]!
      hash[6] = hash[5]!
      hash[5] = hash[4]!
      hash[4] = (hash[3]! + temp1) | 0
      hash[3] = hash[2]!
      hash[2] = hash[1]!
      hash[1] = hash[0]!
      hash[0] = (temp1 + temp2) | 0
    }

    for (i = 0; i < 8; i++) {
      hash[i] = (hash[i]! + oldHash[i]!) | 0
    }
  }

  for (i = 0; i < 8; i++) {
    for (let b = 3; b >= 0; b--) {
      const byte = (hash[i]! >> (8 * b)) & 255
      result += (byte < 16 ? '0' : '') + byte.toString(16)
    }
  }
  return result
}

function hexToBytes(hex: string): number[] {
  const bytes: number[] = []
  for (let c = 0; c < hex.length; c += 2) {
    bytes.push(parseInt(hex.slice(c, c + 2), 16))
  }
  return bytes
}

function bytesToBinaryStr(bytes: number[]): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) {
    s += String.fromCharCode(bytes[i]!)
  }
  return s
}

export function hmacSha256(key: string, message: string): string {
  const keyBytes: number[] = []
  for (let i = 0; i < key.length; i++) keyBytes.push(key.charCodeAt(i))
  if (keyBytes.length > 64) {
    const hashedKey = hexToBytes(sha256(key))
    keyBytes.length = 0
    keyBytes.push(...hashedKey)
  }
  while (keyBytes.length < 64) keyBytes.push(0)

  const oPad: number[] = []
  const iPad: number[] = []
  for (let i = 0; i < 64; i++) {
    oPad[i] = keyBytes[i]! ^ 0x5c
    iPad[i] = keyBytes[i]! ^ 0x36
  }

  const innerHash = sha256(bytesToBinaryStr(iPad) + message)
  const outerHash = sha256(bytesToBinaryStr(oPad) + bytesToBinaryStr(hexToBytes(innerHash)))
  return outerHash
}

/**
 * Computes the 10-digit HMAC-SHA256 code for a coordinate pair using key '67'
 */
export function computeHmacPhoneCode(
  lat: number,
  lng: number,
  keyStr = '67'
): { code10: string; fullHex: string; coordStr: string } {
  const coordStr = `${lat.toFixed(4)},${lng.toFixed(4)}`
  const fullHex = hmacSha256(keyStr, coordStr)
  const prefix16 = fullHex.slice(0, 16)
  const bigIntVal = BigInt('0x' + prefix16)
  const code10 = (bigIntVal % 10000000000n).toString().padStart(10, '0')
  return { code10, fullHex, coordStr }
}

// Regional landmark coordinates with known HMAC-SHA256 (key 67) signatures
export const CANDIDATE_LOCATIONS: { name: string; lat: number; lng: number; code?: string }[] = [
  { name: 'St. Joseph Engineering College (Vamanjoor)', lat: 12.9103, lng: 74.8983, code: '5689629846' },
  { name: 'Karnataka Polytechnic (KPT, Kadri Hills)', lat: 12.9292, lng: 74.9014, code: '4684527375' },
  { name: 'St. Joseph Engineering College Shelter B', lat: 12.9097, lng: 74.8584, code: '5230010340' },
  { name: 'Mangaluru City Town Hall Alpha', lat: 12.9051, lng: 74.8678, code: '5226402780' },
  { name: 'Canara High School Relief Center', lat: 12.9141, lng: 74.8560, code: '6220875158' },
  { name: 'Jeppu Parish Relief Center', lat: 12.8703, lng: 74.8805, code: '3095024080' },
  { name: 'Ullal Coastal Relief Camp', lat: 12.8021, lng: 74.8450, code: '2198212889' },
  { name: 'Vamanjoor Embankment Checkpost', lat: 12.9172, lng: 74.9015, code: '7816691238' },
  { name: 'Gurupura River Bund', lat: 12.9234, lng: 74.8712, code: '3909601940' },
  { name: 'Netravati Basin Bridge', lat: 12.8950, lng: 74.8450, code: '3328383783' },
  { name: 'Ward 1 Canal Belt Center', lat: 12.9120, lng: 74.8650, code: '5578335223' },
  { name: 'Ward 2 Elevated Community Hall', lat: 12.9200, lng: 74.8900, code: '5969481514' },
  { name: 'Ward 3 Embankment Post', lat: 12.8850, lng: 74.8520, code: '8239494544' },
  { name: 'Ward 4 Low-Lying Surge Refuge', lat: 12.9080, lng: 74.8750, code: '5089169360' },
  { name: 'Ward 5 Spillway Buffer Base', lat: 12.8750, lng: 74.8600, code: '3111994522' },
]

/**
 * Reusable Decryption / Coordinate Recovery Function
 *
 * Steps:
 * 1. Takes the 10-digit code (e.g. '5689629846').
 * 2. Obtains candidate list or grid range of coordinates.
 * 3. Applies HMAC-SHA256 with key '67' to each pair `${lat.toFixed(4)},${lng.toFixed(4)}`.
 * 4. Modulo 10^10 to produce 10-digit code.
 * 5. Compares with target code.
 * 6. Returns exact latitude, longitude, and location name upon match.
 */
export function decryptHmacCoordinates(
  phoneCode: string,
  keyStr = '67'
): DecryptedCoordinates | null {
  const cleanedCode = phoneCode.replace(/\D/g, '').slice(-10)
  if (cleanedCode.length !== 10) return null

  // 1. Direct fast-path check against known candidate landmarks
  for (const loc of CANDIDATE_LOCATIONS) {
    const computed = computeHmacPhoneCode(loc.lat, loc.lng, keyStr)
    if (computed.code10 === cleanedCode) {
      return {
        lat: loc.lat,
        lng: loc.lng,
        locationName: loc.name,
        verified: true,
        hashSnippet: computed.fullHex.slice(0, 12),
      }
    }
  }

  // 2. Regional grid search around the disaster operations zone (0.001 step grid)
  for (let lat = 12.85; lat <= 12.96; lat += 0.001) {
    for (let lng = 74.83; lng <= 74.96; lng += 0.001) {
      const computed = computeHmacPhoneCode(lat, lng, keyStr)
      if (computed.code10 === cleanedCode) {
        return {
          lat: parseFloat(lat.toFixed(4)),
          lng: parseFloat(lng.toFixed(4)),
          locationName: `Sector (${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E)`,
          verified: true,
          hashSnippet: computed.fullHex.slice(0, 12),
        }
      }
    }
  }

  return null
}

export const decryptPhoneToCoordinates = decryptHmacCoordinates
