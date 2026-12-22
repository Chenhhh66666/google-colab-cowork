import { assert, test } from 'orca/testing'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PREVIEW_CHUNK_BYTES, readPreviewChunk, resolveMediaPath } from './preview'

test('preview reads media files inside the local root in bounded base64 chunks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'colab-cowork-preview-'))
  try {
    const file = join(root, 'output', 'clip.mp4')
    await mkdir(join(root, 'output'))
    const bytes = Buffer.alloc(PREVIEW_CHUNK_BYTES + 1234)
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251
    await writeFile(file, bytes)

    const first = await readPreviewChunk(root, file, 0)
    assert.equal(first.mime, 'video/mp4')
    assert.equal(first.size, bytes.length)
    assert.equal(first.offset, 0)
    assert.equal(first.next, PREVIEW_CHUNK_BYTES)
    assert.equal(first.done, false)
    assert.equal(first.data.length <= 512 * 1024, true)
    assert.deepEqual(Buffer.from(first.data, 'base64'), bytes.subarray(0, PREVIEW_CHUNK_BYTES))

    const second = await readPreviewChunk(root, file, first.next)
    assert.equal(second.done, true)
    assert.equal(second.next, bytes.length)
    assert.deepEqual(Buffer.from(second.data, 'base64'), bytes.subarray(PREVIEW_CHUNK_BYTES))

    const after = await readPreviewChunk(root, file, bytes.length + 10)
    assert.equal(after.done, true)
    assert.equal(after.data, '')
  } finally { await rm(root, { recursive: true, force: true }) }
})
test('preview refuses paths outside the local root and non-media files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'colab-cowork-preview-'))
  const outside = await mkdtemp(join(tmpdir(), 'colab-cowork-outside-'))
  try {
    const image = join(root, 'frame.png')
    await writeFile(image, Buffer.from([137, 80, 78, 71]))
    await writeFile(join(root, 'notes.txt'), 'hello')
    await writeFile(join(outside, 'secret.png'), Buffer.from([1, 2, 3]))

    assert.equal((await resolveMediaPath(root, image)).mime, 'image/png')
    await assert.rejects(resolveMediaPath(root, join(root, 'notes.txt')), /仅支持预览/)
    await assert.rejects(resolveMediaPath(root, join(outside, 'secret.png')), /只能预览本地工作区内/)
    await assert.rejects(resolveMediaPath(root, join(root, '..', 'x.png')), /只能预览本地工作区内/)
    await assert.rejects(resolveMediaPath(root, join(root, 'missing.png')), /文件不存在/)
    await assert.rejects(resolveMediaPath(root, ''), /文件路径无效/)
    await assert.rejects(resolveMediaPath('', image), /未配置本地工作区路径/)
    await assert.rejects(readPreviewChunk(root, join(root, 'notes.txt')), /仅支持预览/)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('preview supports multiple enabled local roots while rejecting outside paths', async () => {
  const rootA = await mkdtemp(join(tmpdir(), 'colab-cowork-preview-a-'))
  const rootB = await mkdtemp(join(tmpdir(), 'colab-cowork-preview-b-'))
  const outside = await mkdtemp(join(tmpdir(), 'colab-cowork-preview-out-'))
  try {
    const imgA = join(rootA, 'a.png')
    const wavB = join(rootB, 'b.wav')
    const outImg = join(outside, 'c.png')
    await writeFile(imgA, Buffer.from([137, 80, 78, 71]))
    await writeFile(wavB, Buffer.from([82, 73, 70, 70]))
    await writeFile(outImg, Buffer.from([137, 80, 78, 71]))

    assert.equal((await resolveMediaPath([rootA, rootB], imgA)).mime, 'image/png')
    assert.equal((await resolveMediaPath([rootA, rootB], wavB)).mime, 'audio/wav')
    await assert.rejects(resolveMediaPath([rootA, rootB], outImg), /只能预览本地工作区内/)
    await assert.rejects(resolveMediaPath([], imgA), /未配置本地工作区路径/)
  } finally {
    await rm(rootA, { recursive: true, force: true })
    await rm(rootB, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
