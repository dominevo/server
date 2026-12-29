/**
 * What must stand before the signature of a hub proof (D1313): the count of the client, the way in, the
 * judgement of the address, the bound on signatures. The route answers without a login, so each of
 * them is wanted here as a line of code. This reads text: that the lines do what they say is what
 * `hub-proof.routes.spec.ts` proves.
 */
import type { ChainLink } from './many-camera-planes.js'

const ROUTES = 'server/backend/src/api/health/hub-proof.routes.ts'
const JUDGE = 'server/backend/src/api/health/hub-proof-judge.ts'
const MAIN = 'server/backend/src/main.ts'

export const HUB_PROOF_CHAIN: readonly ChainLink[] = [
  {
    file: ROUTES,
    wants:
      /const limited = overLimit\(request, reply, proofsOfClient, arrival\)\s+if \(limited !== null\) return limited\s[\s\S]*?HubProofQuerySchema\.safeParse\(/,
    lost: 'a request for a proof is read before it is counted',
  },
  {
    file: ROUTES,
    wants:
      /const arrival = deps\.arrivals\.of\(request\)[\s\S]*?const \{ via \} = arrival\s+if \(via === null\) return refuse\([\s\S]*?const verdict = await verdictOn\(origin, via\)\s+if \(verdict !== 'prove'\) return refuse\([\s\S]*?\bsign\(hubProofText\(/,
    lost: 'a proof is signed without asking how the caller arrived and for which address',
  },
  {
    file: ROUTES,
    wants:
      /const verdictOn = async \([^)]*\)[^{]*\{\s+const atHand = book\.latest\(\)\s+if \(atHand !== null && judgeHubProof\(atHand, origin, via\) === 'prove'\) return 'prove'\s/,
    lost: 'the address book at hand proves an address without the judgement',
  },
  {
    file: ROUTES,
    wants:
      /const verdictOn = async \((?:(?!\n {2}\}\n)[\s\S])*?const fresh = await book\.fresh\(\)\s+return fresh === null \? 'not-ready' : judgeHubProof\(fresh, origin, via\)\n {2}\}\n/,
    lost: 'the address book just read proves an address without the judgement',
  },
  {
    file: ROUTES,
    wants:
      /const ceiling = signatures\.check\([^\n]*\n\s+if \(!ceiling\.allowed\) \{[\s\S]*?return refuse\([\s\S]*?\bsign\(hubProofText\(/,
    lost: 'the signatures of a second have no bound',
  },
  {
    file: JUDGE,
    wants: /= describeClientNetwork\(request, network\)[\s\S]*?case 'unknown':\s+return UNTOLD/,
    lost: 'the way in is not the judgement of the network policy, or a caller nobody can place is placed',
  },
  {
    file: JUDGE,
    wants:
      /if \(places === null\) return UNTOLD\s+if \(places\.gateways\.has\(ip\)\) return \{ via: 'other'[^\n]*\n\s+if \(places\.own\.has\(ip\)\) return \{ via: 'other'/,
    lost: 'who dials from an address of the hub or from its gateway counts as one from home',
  },
  {
    file: MAIN,
    wants:
      /createHubArrivals\(\{\s+readPlaces: readHubPlaces,\s+network: authNetwork,[\s\S]*?registerHubProofRoutes\(fastify, \{(?:(?!\n {4}\}\)\n)[\s\S])*?\barrivals: hubArrivals,\s+network: authNetwork,/,
    lost: 'the route is not given the network policy and the own places of the hub',
  },
]
