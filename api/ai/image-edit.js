import { readCookie, readSessionToken, SESSION_COOKIE_NAME } from '../../server/session.js'

const commonPrompt = [
  'Create a polished commercial photograph by editing the supplied product photo.',
  'Keep the same product identity, recognizable silhouette, label text, package design, and approximate quantity. Small natural changes in perspective and surface detail are acceptable.',
  'Change the scene, background, lighting, and supporting props to create an appealing photograph; do not make the product look artificially cut out.',
  'Do not invent claims, certifications, brand marks, labels, or additional products. Keep the product as the clear subject.',
].join(' ')

const imageStyles = {
  clean: {
    label: '깔끔한 배경',
    prompt:
      'Use a clean, bright neutral studio setting with a soft off-white or pale warm-gray background, gentle daylight, subtle natural shadow, and minimal styling. Keep generous visual breathing room around the product.',
  },
  studio: {
    label: '스튜디오 연출',
    prompt:
      'Create a refined studio campaign photograph with warm directional softbox lighting, nuanced shadows, a restrained premium backdrop, and a small number of tasteful supporting props that suit the product category.',
  },
  table: {
    label: '식탁 분위기',
    prompt:
      'Place the product in a welcoming Korean home dining scene with warm natural window light, a realistic tabletop, and a few relevant serving items. Make the scene feel lived-in but uncluttered, with the product clearly in focus.',
  },
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store')

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST')
    return response.status(405).json({ error: 'Method not allowed' })
  }

  const session = readSessionToken(readCookie(request, SESSION_COOKIE_NAME))
  if (!session) return response.status(401).json({ error: 'Unauthorized' })

  let form
  try {
    form = request.body instanceof FormData ? request.body : await request.formData()
  } catch {
    return response.status(400).json({ error: '이미지 요청을 확인해 주세요.' })
  }

  const image = form.get('image')
  const style = String(form.get('style') || '')
  if (!(image instanceof File) || !['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) {
    return response.status(400).json({ error: 'JPG, PNG 또는 WebP 이미지를 선택해 주세요.' })
  }
  if (image.size > 5 * 1024 * 1024) return response.status(413).json({ error: '이미지는 5MB 이하로 올려 주세요.' })
  if (!imageStyles[style]) return response.status(400).json({ error: '이미지 스타일을 선택해 주세요.' })

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  const apiToken = process.env.CLOUDFLARE_API_TOKEN
  if (!accountId || !apiToken) return response.status(503).json({ error: 'Cloudflare AI 설정이 없습니다.' })

  try {
    const requestBody = new FormData()
    requestBody.set('prompt', `${commonPrompt} ${imageStyles[style].prompt}`)
    requestBody.set('image', image, image.name || 'product-image')
    requestBody.set('width', '1024')
    requestBody.set('height', '1024')

    const aiResponse = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}` },
        body: requestBody,
        signal: AbortSignal.timeout(90000),
      },
    )
    if (!aiResponse.ok) {
      console.error('Cloudflare image edit failed:', aiResponse.status)
      return response.status(502).json({ error: '이미지를 꾸미지 못했습니다. 잠시 후 다시 시도해 주세요.' })
    }

    const result = await aiResponse.json()
    if (!result.result?.image) return response.status(502).json({ error: 'AI 이미지 응답이 비어 있습니다.' })
    return response.status(200).json({ image: result.result.image })
  } catch (error) {
    console.error('Cloudflare image edit request failed:', error)
    return response.status(502).json({ error: 'AI 서비스에 연결하지 못했습니다.' })
  }
}
