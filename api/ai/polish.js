import { readCookie, readSessionToken, SESSION_COOKIE_NAME } from '../../server/session.js'

function getRequestBody(request) {
  if (typeof request.body === 'string') return JSON.parse(request.body)
  return request.body || {}
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store')

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST')
    return response.status(405).json({ error: 'Method not allowed' })
  }

  const session = readSessionToken(readCookie(request, SESSION_COOKIE_NAME))
  if (!session) return response.status(401).json({ error: 'Unauthorized' })

  let text
  try {
    text = String(getRequestBody(request).text || '').trim()
  } catch {
    return response.status(400).json({ error: 'Invalid request' })
  }
  if (!text || text.length > 2000) return response.status(400).json({ error: '상품 소개를 확인해 주세요.' })

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  const apiToken = process.env.CLOUDFLARE_API_TOKEN
  if (!accountId || !apiToken) return response.status(503).json({ error: 'Cloudflare AI 설정이 없습니다.' })

  try {
    const aiResponse = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/google/gemma-4-26b-a4b-it`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          messages: [
            {
              role: 'system',
              content:
                '당신은 한국 소상공인의 상품 소개 문구를 자연스럽게 다듬는 편집자입니다. 입력된 사실만 사용하고 원산지, 품질, 효능, 인증, 수량 등 새 사실을 만들지 마세요. 설명이나 따옴표 없이 다듬은 문구만 한국어로 반환하세요.',
            },
            { role: 'user', content: text },
          ],
          max_tokens: 500,
          temperature: 0.5,
        }),
      },
    )

    const result = await aiResponse.json()
    if (!aiResponse.ok) {
      console.error('Cloudflare text polish failed:', aiResponse.status)
      return response.status(502).json({ error: '문구를 다듬지 못했습니다. 잠시 후 다시 시도해 주세요.' })
    }

    const polished = result.result?.response?.trim()
    if (!polished) return response.status(502).json({ error: 'AI 응답이 비어 있습니다.' })
    return response.status(200).json({ text: polished })
  } catch (error) {
    console.error('Cloudflare text polish request failed:', error)
    return response.status(502).json({ error: 'AI 서비스에 연결하지 못했습니다.' })
  }
}
