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
  let productName
  let feature
  try {
    const body = getRequestBody(request)
    text = String(body.text || '').trim()
    productName = String(body.productName || '').trim()
    feature = String(body.feature || '').trim()
  } catch {
    return response.status(400).json({ error: 'Invalid request' })
  }
  if (!text || text.length > 2000 || productName.length > 120 || feature.length > 300) {
    return response.status(400).json({ error: '상품 정보를 확인해 주세요.' })
  }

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
                '당신은 한국 소상공인의 짧은 상품 소개를 풍성하게 확장하는 편집자입니다. 상품명, 상품특징, 원문을 바탕으로 자연스러운 한국어 소개글 2~3문단, 약 150~300자로 작성하세요. 식품이라면 해당 품목에 관해 일반적으로 확실히 알려진 보관 방법과 대표적인 영양소를 간결하게 덧붙일 수 있습니다. 품목이 불분명하거나 확신할 수 없는 정보는 추가하지 마세요. 제품별 맛과 식감, 신선도, 배송 상태, 원산지, 재배 방식, 품질 등급, 효능, 인증, 가격, 수량은 입력에 없는 한 만들지 마세요. 질병 예방이나 치료 효과를 주장하지 마세요. 설명이나 따옴표 없이 완성된 소개글만 반환하세요.',
            },
            { role: 'user', content: `상품명: ${productName || '미입력'}\n상품특징: ${feature || '미입력'}\n원문: ${text}` },
          ],
          chat_template_kwargs: { enable_thinking: false },
          max_completion_tokens: 1200,
          temperature: 0.5,
        }),
      },
    )

    const result = await aiResponse.json()
    if (!aiResponse.ok) {
      console.error('Cloudflare text polish failed:', aiResponse.status)
      return response.status(502).json({ error: '문구를 다듬지 못했습니다. 잠시 후 다시 시도해 주세요.' })
    }

    const polished = result.result?.choices?.[0]?.message?.content?.trim()
    if (!polished) return response.status(502).json({ error: 'AI 응답이 비어 있습니다.' })
    return response.status(200).json({ text: polished })
  } catch (error) {
    console.error('Cloudflare text polish request failed:', error?.name || 'UnknownError')
    return response.status(502).json({ error: 'AI 서비스에 연결하지 못했습니다.' })
  }
}
