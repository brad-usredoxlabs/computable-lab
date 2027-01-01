import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ScientificMarkdown } from './ScientificMarkdown'
import { ModelOutput } from './liveOutput'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('renders prose, tables, read-only tasks and math without assigning status to model claims', () => {
  const { container } = render(<ScientificMarkdown text={'## Fit\n\n**Verified** $x^2$\n\n- [x] Read\n\n|x|y|\n|-|-|\n|1|2|'}/>)
  expect(screen.getByRole('heading')).toHaveTextContent('Fit')
  expect(screen.getByRole('checkbox')).toBeDisabled()
  expect(screen.getByRole('table')).toBeVisible()
  expect(container.querySelector('.katex math')).toBeTruthy()
  expect(container.querySelector('.sci-result')).toBeNull()
})

it('keeps untrusted markup, remote images and unsafe links inert', () => {
  const {container} = render(<ScientificMarkdown text={'<script>alert(1)</script>\n\n![image](https://example.org/img) [bad](javascript:alert) [record](/record/fake) [paper](https://example.org/) $\\\\href{javascript:alert}{bad}$'}/>)
  expect(container.querySelector('script,img')).toBeNull()
  expect(screen.getByRole('link')).toHaveTextContent('paper')
})

it('decorates references only in prose and copies Markdown exactly', () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const text = '**[source:a]** and `[source:a]`'
  render(<ScientificMarkdown text={text} copy renderText={part => part.replace('[source:a]', 'Source 1')}/>)
  expect(screen.getByText('Source 1')).toBeVisible()
  expect(screen.getByText('[source:a]').tagName).toBe('CODE')
  fireEvent.click(screen.getByText('Copy reply'))
  expect(writeText).toHaveBeenCalledWith(text)
})

it('shows incomplete code immediately, then colors it without changing the text', async () => {
  const text = '~~~python\ndef predict(x):\n    return x'
  const {container,rerender} = render(<ScientificMarkdown text={text} streaming/>)
  expect(container.querySelector('code')?.textContent).toBe(text.slice(10))
  rerender(<ScientificMarkdown text={text+'\n~~~'}/>)
  await waitFor(() => expect(container.querySelector('code span[style]')).toBeTruthy(), {timeout:10000})
  expect(container.querySelector('code')?.textContent).toBe(text.slice(10))
}, 12000)

it('starts with the full raw stream and returns to it after formatting', () => {
  const text = '**raw**'
  render(<ModelOutput text={text} snapshot={()=>text} streaming retention="until next message"/>)
  expect(screen.getByText(text)).toBeVisible()
  fireEvent.click(screen.getByText('Show formatted output'))
  expect(screen.getByText('raw').tagName).toBe('STRONG')
  fireEvent.click(screen.getByText('Show raw output'))
  expect(screen.getByText(text)).toBeVisible()
})

it('shortens identifiers only in answer prose and preserves the exact original on copy', async () => {
  const id = 'MSP-0123456789ABCDEF'
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const text = 'Step 3 references “Sample” (' + id + ') at 25 °C. `' + id + '`'
  const {container} = render(<ScientificMarkdown reply copy text={text}/>)
  const button = screen.getByRole('button', {name:'Show full ID for Material CDEF'})
  expect(button).toHaveTextContent('Material CDEF')
  expect(container.querySelector('code')).toHaveTextContent(id)
  expect(container.querySelector('.reply-step')).toHaveTextContent('Step 3')
  expect(container.querySelector('.reply-quantity')).toHaveTextContent('25 °C')
  expect(container.querySelector('.reply-term')).toHaveTextContent('“Sample”')
  fireEvent.click(button)
  expect(button).toHaveTextContent(id)
  fireEvent.click(button)
  expect(screen.queryByRole('link')).toBeNull()
  fireEvent.click(screen.getByText('Copy reply'))
  await screen.findByText('Copied')
  expect(writeText).toHaveBeenCalledWith(text)
})

it('keeps ambiguous identifiers distinct and leaves source authorization to the citation renderer', () => {
  const ids = ['DM-0123456789ABCDEF-v1', 'DM-FFFFFFFFFFFFCDEF-v1']
  const citation = '[source:MSP-0123456789ABCDEF]'
  render(<ScientificMarkdown reply text={ids.join(' and ') + ' ' + citation}
    renderText={token => token === citation ? 'Source 1' : token}/>)
  for (const id of ids) expect(screen.getByText(id)).toBeVisible()
  expect(screen.getByText(/Source 1/)).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})

it('breaks long plain replies at sentence boundaries without changing any words', () => {
  const text = ('A short note about the report and the remaining decisions. ').repeat(8).trim()
  const {container} = render(<ScientificMarkdown reply text={text}/>)
  const paragraphs = Array.from(container.querySelectorAll('p'))
  expect(paragraphs.length).toBeGreaterThan(1)
  expect(paragraphs.map(p => p.textContent).join('')).toEqual(text)
})

it('accents only the first sentence across inline formatting and decimal values', () => {
  const text = '**The estimate** is 2.5 mL. A second sentence.\n\nAnother paragraph.'
  const {container,rerender} = render(<ScientificMarkdown reply streaming text={text}/>)
  for (const streaming of [true, false]) {
    rerender(<ScientificMarkdown reply streaming={streaming} text={text}/>)
    const lead = Array.from(container.querySelectorAll('.reply-lead')).map(el => el.textContent).join('')
    expect(lead).toBe('The estimate is 2.5 mL.')
    expect(container.querySelector('p')).toHaveTextContent('The estimate is 2.5 mL. A second sentence.')
  }
  rerender(<ScientificMarkdown text={text}/>)
  expect(container.querySelector('.reply-lead')).toBeNull()
})

it('distinguishes section labels from bold values in replies, including nested lists', () => {
  const text = '**Here is the plan.**\n\n**Run summary**\n\n- **Action:** check **Sample A**\n- **Volume**: **pending**\n  - **Another label:** details'
  const {container,rerender} = render(<ScientificMarkdown reply text={text}/>)
  expect(Array.from(container.querySelectorAll('.reply-section'), el => el.textContent))
    .toEqual(['Run summary', 'Action:', 'Volume:', 'Another label:'])
  expect(container.querySelector('.reply-lead')).toHaveTextContent('Here is the plan.')
  expect(screen.getByText('pending').tagName).toBe('STRONG')
  rerender(<ScientificMarkdown text={text}/>)
  expect(container.querySelector('.reply-section')).toBeNull()
})
