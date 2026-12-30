import { describe, expect, it } from 'vitest'
import { markup, richText } from './markup'

describe('markup', () => {
  it('escapes everything that is not markup', () => {
    expect(markup('<script>alert(1)</script> & <b>x</b>')).toBe('<p>alert(1) &amp; x</p>')
    expect(markup('a "quote" & \'apostrophe\'')).toBe('<p>a &quot;quote&quot; &amp; &#39;apostrophe&#39;</p>')
  })
  it('makes bold, italic, lists and outside links', () => {
    expect(markup('Complete **30 hours**')).toBe('<p>Complete <strong>30 hours</strong></p>')
    expect(markup('//This does not// count')).toBe('<p><em>This does not</em> count</p>')
    expect(markup('* one\n* two')).toBe('<ul><li>one</li><li>two</li></ul>')
    expect(markup('see [[https://example.org/x|the guide]]')).toBe('<p>see <a href="https://example.org/x" target="_blank" rel="noopener noreferrer">the guide</a></p>')
  })
  it('keeps a bare address as words, not italics', () => {
    expect(markup('at https://example.org/a')).toBe('<p>at https://example.org/a</p>')
  })
  it('never makes a javascript: link', () => {
    expect(markup('[[javascript:alert(1)|click]]')).not.toContain('href')
  })
})

describe('rich text from ScoutsTracker\'s editor', () => {
  it('keeps the structure and drops styling', () => {
    expect(markup('<h1 style="color:red">Plan</h1><p><span style="font-size:12px" title="x">Friday&nbsp;night</span></p><ul><li>Tents</li><li><strong>Stoves</strong></li></ul>'))
      .toBe('<h3>Plan</h3><p>Friday&nbsp;night</p><ul><li>Tents</li><li><strong>Stoves</strong></li></ul>')
  })
  it('drops empty paragraphs, scripts and anything not on the list', () => {
    expect(richText('<p>&nbsp;</p><p>One</p><script>alert(1)</script><img src=x onerror=alert(1)><iframe src="x"></iframe><p onclick="x()">Two & <b>three</b></p>'))
      .toBe('<p>One</p><p>Two &amp; <b>three</b></p>')
  })
  it('keeps only web and mail links', () => {
    expect(richText('<p><a href="https://example.com/a?b=1" class="x">site</a> <a href="javascript:alert(1)">bad</a> <a href="mailto:a@example.com">mail</a></p>'))
      .toBe('<p><a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">site</a> bad <a href="mailto:a@example.com" target="_blank" rel="noopener noreferrer">mail</a></p>')
  })
  it('closes what was left open and ignores stray closings', () => {
    expect(richText('</div><p>One<ul><li>a<li>b</ul><table><tr><td>x')).toBe('<p>One</p><ul><li>a<li>b</li></li></ul><table><tr><td>x</td></tr></table>')
    expect(richText('1 < 2 <notatag> "q"')).toBe('1 &lt; 2  &quot;q&quot;')
  })
})
