import { expect, test } from 'bun:test'
import {
  defineConfig,
  configProblems,
  entitlementsFor,
  declaredCapabilities,
  allowedLink,
  allowedAppLink,
  appSiteAssociation,
  shellConfig,
  contentSecurityPolicy,
  launchScreen,
  permissionReasons,
} from './index.tjs'
import { withPath } from './config.tjs'
import { CONTRACT_CONFIG } from './contract.tjs'
import { s } from 'tosijs-schema'

const base = {
  appId: 'net.tosijs.game',
  name: 'Game',
  products: [{ id: 'full', grants: ['full_game'] }],
  achievements: [{ id: 'a', name: 'A' }],
  targets: ['web', 'ios'],
}

test('a valid config is returned as is', () => {
  expect(defineConfig(base)).toBe(base)
})

test('a product may be a subscription, with a group and a period', () => {
  const cloud = {
    id: 'cloud_yearly',
    grants: ['cloud'],
    subscription: { group: 'Cloud', period: 'year' },
  }
  expect(
    defineConfig({ ...base, products: [...base.products, cloud] }).products[1]
  ).toBe(cloud)
  expect(
    configProblems({
      ...base,
      products: [
        {
          id: 'monthly',
          grants: ['cloud'],
          subscription: { group: 'Cloud', period: 'fortnight' },
        },
        {
          id: 'nameless',
          grants: ['cloud'],
          subscription: { group: ' ', period: 'month' },
        },
      ],
    })
  ).toEqual([
    'product "monthly": a subscription renews every week, month, year, not "fortnight"',
    'product "nameless": a subscription needs its group (the store\'s subscription group, by name)',
  ])
  // The shell is told ids only: a store knows which of its products renew.
  expect(
    shellConfig(defineConfig({ ...base, products: [cloud] })).products
  ).toEqual(['cloud_yearly'])
})

test('problems the shape cannot express are each named', () => {
  const problems = configProblems({
    ...base,
    appId: 'game',
    products: [
      { id: 'full', grants: [] },
      { id: 'full', grants: ['x'] },
    ],
    achievements: [base.achievements[0], base.achievements[0]],
    targets: [],
  })
  expect(problems).toEqual([
    'appId "game" is not reverse-DNS (e.g. net.example.game)',
    'product "full" is declared twice',
    'achievement "a" is declared twice',
    'product "full" grants no entitlements',
    'no targets',
  ])
  expect(() => defineConfig({ ...base, appId: 'game' })).toThrow(/reverse-DNS/)
})

test('a config of the wrong shape is refused at the boundary', () => {
  const result: any = defineConfig({ ...base, targets: ['xbox'] } as any)
  expect(result).toBeInstanceOf(Error)
  expect(String(result.message)).toMatch(/NativeConfig|Target/)
})

test('entitlements are the union of what owned products grant, ignoring unknown ids', () => {
  expect(
    entitlementsFor(CONTRACT_CONFIG, [
      'contract_sale',
      'contract_unlock',
      'gone',
    ])
  ).toEqual(['full_game', 'soundtrack'])
})

test('capabilities are optional, and a switched-off one is not declared', () => {
  expect(configProblems(base)).toEqual([])
  expect(declaredCapabilities(base)).toEqual({})
  const config = {
    ...base,
    capabilities: {
      keepAwake: true,
      share: false,
      openExternal: ['https://tosijs.net/', 'mailto:'],
    },
  }
  expect(configProblems(config)).toEqual([])
  expect(declaredCapabilities(config)).toEqual({
    keepAwake: true,
    openExternal: ['https://tosijs.net/', 'mailto:'],
  })
})

test('a capability the package does not know, or a wrong value, is named', () => {
  const problems = configProblems({
    ...base,
    capabilities: { teleport: true, keepAwake: 'yes', openExternal: [] },
  })
  expect(problems).toEqual([
    'capability "teleport" is not one of: appLinks, backgroundAudio, camera, car, cleartextMedia, cloudFiles, cloudSaves, deviceBackup, downloads, files, keepAwake, library, location, microphone, motion, network, notifications, openExternal, reviews, settings, share, siri, takePhoto, tasks',
    'capability "keepAwake" is true or left out',
    'capability "openExternal" is a list of link prefixes, e.g. ["https://example.com/", "mailto:"]',
  ])
})

test('siri and car need a library, and a library needs background audio', () => {
  const problems = (capabilities: Record<string, unknown>) =>
    configProblems({ ...base, capabilities })
  const siri = 'So you can ask for a show by name.'
  expect(
    problems({
      backgroundAudio: 'speech',
      library: 'podcasts',
      siri,
      car: true,
    })
  ).toEqual([])
  expect(problems({ library: 'podcasts' })[0]).toContain('backgroundAudio')
  expect(problems({ backgroundAudio: true, siri })[0]).toContain('"library"')
  expect(problems({ backgroundAudio: true, car: true })[0]).toContain(
    '"library"'
  )
  expect(problems({ backgroundAudio: true, library: 'films' })[0]).toContain(
    'podcasts, music, audiobooks, radio'
  )
  // Siri shows the player the reason, so it can't be a bare true.
  expect(
    problems({ backgroundAudio: true, library: 'podcasts', siri: true })[0]
  ).toContain('reason')
})

test('settings are a schema a settings page can show; anything else is refused, naming the setting', () => {
  const settings = s.object({
    sound: s.boolean.title('Sound').default(true),
    speed: s
      .union([s.const('slow').title('Slow'), s.const('fast').title('Fast')])
      .default('slow'),
    level: s.enum(['easy', 'hard']).default('easy'),
    volume: s.number.min(0).max(100).default(70),
    name: s.string.max(20).default(''),
    email: s.email.default('a@b.co'),
    version: s.string.meta({ readOnly: true }).default('1.0'),
    display: s
      .object({ size: s.integer.min(1).max(5).default(3) })
      .title('Display'),
  })
  expect(configProblems({ ...base, capabilities: { settings } })).toEqual([])
  expect(
    configProblems({ ...base, capabilities: { settings: settings.schema } })
  ).toEqual([])
  const refused = (properties: Record<string, unknown>) =>
    configProblems({
      ...base,
      capabilities: { settings: { type: 'object', properties } },
    })
  expect(
    refused({
      tags: { type: 'array', items: { type: 'string' }, default: [] },
    })[0]
  ).toMatch(/^settings\.tags is not a setting a settings page can show/)
  expect(refused({ sound: { type: 'boolean' } })).toEqual([
    'settings.sound (a toggle setting): Missing default',
  ])
  expect(
    refused({ size: { type: 'integer', minimum: 1, maximum: 5, default: 9 } })
  ).toEqual(['settings.size: its default 9 is not a value it allows'])
  expect(
    refused({ name: { type: 'string', default: '', widget: 'big' } })
  ).toEqual(['settings.name (a text setting): Unexpected widget'])
  expect(
    refused({ 'two words': { type: 'boolean', default: true } })[0]
  ).toMatch(/is not a plain name/)
  expect(
    refused({ shape: { anyOf: [{ type: 'object' }], default: {} } })[0]
  ).toMatch(/^settings\.shape \(a choice setting\)/)
  expect(
    refused({
      outer: {
        type: 'object',
        title: 'Outer',
        properties: { inner: { type: 'object', title: 'In', properties: {} } },
      },
    })
  ).toEqual(['settings.outer.inner: a group holds settings, not groups'])
  expect(refused({ group: { type: 'object', properties: {} } })).toEqual([
    'settings.group (a group): Missing title',
  ])
  expect(
    configProblems({
      ...base,
      capabilities: { settings: { type: 'array' } },
    })[0]
  ).toMatch(/capability "settings" is an object schema of settings/)
})

test('an openExternal entry that could match more than it says is refused', () => {
  const problems = (entry: unknown) =>
    configProblems({ ...base, capabilities: { openExternal: [entry] } })
  for (const entry of [
    'https://tosijs.net', // would also match https://tosijs.net.example.com
    'http://tosijs.net/',
    'https://TOSIJS.net/', // not as the browser writes it
    'https://tosijs.net/a/../b/',
    'tosijs.net',
    'javascript:',
    42,
  ]) {
    expect(problems(entry)).toHaveLength(1)
    expect(problems(entry)[0]).toMatch(/openExternal entry/)
  }
  for (const entry of [
    'https://tosijs.net/',
    'https://tosijs.net/docs/',
    'https://',
    'mailto:',
  ]) {
    expect(problems(entry)).toEqual([])
  }
})

test('withPath gives an address with no path the `/` HTTP sends for it, and leaves the rest alone', () => {
  expect(withPath('https://feed.20k.org')).toBe('https://feed.20k.org/')
  expect(withPath('https://example.com?q=1#a')).toBe(
    'https://example.com/?q=1#a'
  )
  expect(withPath('http://example.com')).toBe('http://example.com/')
  for (const url of [
    'https://example.com/',
    'https://example.com/feed.xml',
    'mailto:hello@tosijs.net',
    'https://',
    'ftp://example.com',
  ])
    expect(withPath(url)).toBe(url)
  // Tidied, it is then held to allowedLink as any other address.
  expect(allowedLink(['https://'], withPath('https://feed.20k.org'))).toBe(
    'https://feed.20k.org/'
  )
  expect(
    allowedLink(['https://'], withPath('https://someone@example.com'))
  ).toBe(null)
})

test('allowedLink allows only what starts with an entry and means what it reads', () => {
  const entries = ['https://tosijs.net/native/', 'mailto:']
  expect(allowedLink(entries, 'https://tosijs.net/native/docs/?a=1#b')).toBe(
    'https://tosijs.net/native/docs/?a=1#b'
  )
  expect(allowedLink(entries, 'https://tosijs.net/native/?next=../x')).toBe(
    'https://tosijs.net/native/?next=../x'
  )
  expect(allowedLink(entries, 'mailto:hello@tosijs.net')).toBe(
    'mailto:hello@tosijs.net'
  )
  for (const url of [
    'HTTPS://TOSIJS.NET/native/', // not as the address bar shows it
    'https://tosijs.net/native/x/../y', // a browser would open /native/y: refused, not tidied
    'https://tosijs.net/native/a b',
    'https:///native/',
    'https://tosijs.net/native', // the entry ends with a slash
    'https://tosijs.net/native/%2e%2e/other/',
    'https://tosijs.net.example.com/native/',
    'https://user:pass@tosijs.net/native/',
    'http://tosijs.net/native/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'nonsense',
  ]) {
    expect(allowedLink(entries, url)).toBeNull()
  }
  expect(
    allowedLink(['https://tosijs.net/'], 'mailto:hello@tosijs.net')
  ).toBeNull()
  expect(allowedLink(['https://'], 'https://anywhere.example/')).toBe(
    'https://anywhere.example/'
  )
})

test('appLinks names bare host names and plain paths, at least one of each', () => {
  const problems = (appLinks: unknown) =>
    configProblems({ ...base, capabilities: { appLinks } as any })
  expect(
    problems({
      domains: ['example.com', 'www.example.com'],
      paths: ['/play', '/code'],
    })
  ).toEqual([])
  expect(problems({ domains: ['example.com'], paths: ['/'] })).toEqual([])
  expect(
    problems({ domains: ['example.com'], paths: ['/a-b/c_d/e.f~'] })
  ).toEqual([])
  expect(problems(false)).toEqual([])
  for (const domain of [
    'https://example.com', // a scheme
    'example.com:8443', // a port
    'example.com/play', // a path
    '*.example.com', // a wildcard
    'Example.com', // not as the browser writes it
    'localhost', // not a domain Apple will ask
    'example..com',
    '-example.com',
    ' example.com',
    42,
  ]) {
    expect(problems({ domains: [domain], paths: ['/play'] })).toHaveLength(1)
    expect(problems({ domains: [domain], paths: ['/play'] })[0]).toMatch(
      /appLinks domain/
    )
  }
  for (const path of [
    'play', // no leading slash
    '/play/', // a trailing slash
    '/play/*', // a wildcard
    '/play?x=1',
    '/play#top',
    '/a/../b',
    '/.',
    '//play',
    '/pl ay',
    '/pl%61y',
    '',
    null,
  ]) {
    expect(problems({ domains: ['example.com'], paths: [path] })).toHaveLength(
      1
    )
    expect(problems({ domains: ['example.com'], paths: [path] })[0]).toMatch(
      /appLinks path/
    )
  }
  expect(problems({ domains: [], paths: [] })).toEqual([
    "appLinks.domains is a list of at least one host name, e.g. ['example.com']",
    "appLinks.paths is a list of at least one path, e.g. ['/play'] (or ['/'] for the whole site)",
  ])
  expect(
    problems({ domains: ['example.com'], paths: ['/play'], apps: [] })
  ).toEqual(['appLinks.apps is not one of: domains, paths'])
  expect(problems(['example.com'])).toHaveLength(1)
  expect(problems(true)).toHaveLength(1)
  expect(() =>
    defineConfig({
      ...base,
      capabilities: { appLinks: { domains: ['example.com'], paths: ['play'] } },
    } as any)
  ).toThrow(/appLinks path "play"/)
})

test('allowedAppLink lets through a link the config claims, and refuses the rest rather than tidying it', () => {
  const appLinks = {
    domains: ['example.com', 'www.example.com'],
    paths: ['/play', '/code'],
  }
  for (const url of [
    'https://example.com/play',
    'https://example.com/play/',
    'https://example.com/play/7',
    'https://example.com/play/7?t=42#start', // query and fragment are the app's own
    'https://example.com/play?next=../admin', // not a step in the path
    'https://www.example.com/code/abc',
  ])
    expect(allowedAppLink(appLinks, url)).toBe(url)
  for (const url of [
    'https://example.com/player', // only starts like a claimed path
    'https://example.com/', // the site itself
    'https://example.com', // the same, with no path
    'https://example.com/other/play',
    'https://example.com/Play', // paths are case-sensitive, as Apple's matching is
    'https://example.org/play', // another domain
    'https://example.com.evil.example/play',
    'https://api.example.com/play', // each host is its own
    'https://EXAMPLE.com/play', // not as the browser writes it
    'https://example.com:443/play', // a port
    'https://user@example.com/play',
    'http://example.com/play',
    'example.com/play',
    'https://example.com/play/../admin',
    'https://example.com/play/%2e%2e/admin',
    'https://example.com/play/.%2E/admin',
    'https://example.com/play/./7',
    'https://example.com/play/a b',
    'https://example.com\\@evil.example/play',
    'tosijs://app/play',
    '',
  ])
    expect(allowedAppLink(appLinks, url)).toBeNull()
  // `/` claims the whole site, and a link with no path is the site's `/`.
  const site = { domains: ['example.com'], paths: ['/'] }
  for (const url of [
    'https://example.com',
    'https://example.com/',
    'https://example.com/a/b?c',
  ])
    expect(allowedAppLink(site, url)).toBe(url)
  expect(allowedAppLink(site, 'https://example.com/a/../b')).toBeNull()
})

test("appSiteAssociation is the site's file naming the app, for each path and what is below it", () => {
  const config = defineConfig({
    ...base,
    capabilities: {
      appLinks: { domains: ['example.com'], paths: ['/play', '/code'] },
    },
  })
  const text = appSiteAssociation(config, 'ABCDE12345')
  expect(JSON.parse(text)).toEqual({
    applinks: {
      details: [
        {
          appIDs: ['ABCDE12345.net.tosijs.game'],
          components: [
            { '/': '/play' },
            { '/': '/play/*' },
            { '/': '/code' },
            { '/': '/code/*' },
          ],
        },
      ],
    },
  })
  const whole = defineConfig({
    ...base,
    capabilities: { appLinks: { domains: ['example.com'], paths: ['/'] } },
  })
  expect(
    JSON.parse(appSiteAssociation(whole, 'ABCDE12345')).applinks.details[0]
      .components
  ).toEqual([{ '/': '/*' }])
  expect(() => appSiteAssociation(base, 'ABCDE12345')).toThrow(
    /declares no appLinks/
  )
  expect(() => appSiteAssociation(config, 'abcde12345')).toThrow(/team id/)
  expect(() => appSiteAssociation(config, 'ABCDE')).toThrow(/team id/)
})

test('the shell gets the declared capabilities and nothing it does not need', () => {
  expect(shellConfig(CONTRACT_CONFIG)).toEqual({
    appId: 'net.tosijs.native-hello',
    name: 'tosijs-native hello',
    products: ['contract_unlock', 'contract_sale', 'contract_monthly'],
    achievements: ['contract_first', 'contract_second'],
    capabilities: {
      cloudFiles: true,
      cloudSaves: true,
      files: true,
      keepAwake: true,
      microphone: 'The contract suite asks, to check what is answered.',
      motion: 'The contract suite asks, to check what is answered.',
      notifications: true,
      share: true,
      openExternal: ['https://tosijs.net/native/', 'mailto:'],
      network: ['https://allowed.invalid/', 'https://www.iana.org/'],
      downloads: true,
      reviews: true,
      tasks: true,
      backgroundAudio: true,
      library: 'podcasts',
      siri: 'The contract suite asks, to check what is answered.',
      car: true,
      location: {
        reason: 'The contract suite checks what is answered.',
        background: true,
        approximate: false,
      },
      appLinks: { domains: ['tosijs.net'], paths: ['/hello'] },
      // As plain JSON Schema, though the config wrote it with tosijs-schema's builders.
      settings: (CONTRACT_CONFIG.capabilities as any).settings.schema,
    },
    appStoreId: null,
    csp: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: tosijs://downloads https://downloads.tosijs.invalid https://allowed.invalid/ https://www.iana.org/; media-src 'self' data: blob: tosijs://downloads https://downloads.tosijs.invalid https://allowed.invalid/ https://www.iana.org/; font-src 'self' data: https://allowed.invalid/ https://www.iana.org/; worker-src 'self' blob:; connect-src 'self' tosijs://downloads https://downloads.tosijs.invalid https://allowed.invalid/ https://www.iana.org/; frame-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self'",
    // Say nothing, and it is the app's icon and name.
    launch: {
      background: '#ffffff',
      darkBackground: '#ffffff',
      text: '#000000',
      darkText: '#000000',
      android: {
        background: '#ffffff',
        darkBackground: '#ffffff',
        text: '#000000',
        darkText: '#000000',
      },
      image: false,
      fit: null,
      width: null,
      name: CONTRACT_CONFIG.name,
    },
  })
})

test('the page may load nothing from the network unless the config says where', () => {
  const closed = contentSecurityPolicy(base)
  expect(closed).toContain("connect-src 'self';")
  expect(closed).toContain("img-src 'self' data: blob:;")
  expect(closed).not.toContain('https')
  const open = contentSecurityPolicy({
    ...base,
    capabilities: {
      network: ['https://api.example.com/', 'https://cdn.example.com/a/'],
    },
  })
  expect(open).toContain(
    "connect-src 'self' https://api.example.com/ https://cdn.example.com/a/;"
  )
  expect(open).toContain(
    "media-src 'self' data: blob: https://api.example.com/ https://cdn.example.com/a/;"
  )
  // Data, never code: scripts, styles and frames stay the app's own.
  expect(open).toContain("script-src 'self' 'wasm-unsafe-eval';")
  expect(open).toContain("style-src 'self' 'unsafe-inline';")
  expect(open).toContain("frame-src 'self' blob: data:;")
  // Any https address is written as the scheme; a shell's own bridge address is added.
  expect(
    contentSecurityPolicy(
      { ...base, capabilities: { network: ['https://'] } },
      { connect: 'ipc: http://ipc.localhost' }
    )
  ).toContain("connect-src 'self' ipc: http://ipc.localhost https:;")
  // Switched off is not declared.
  expect(
    contentSecurityPolicy({ ...base, capabilities: { network: false } })
  ).toBe(closed)
})

test('with downloads, the page may play, show and read them from their own origin, and nothing more', () => {
  const policy = contentSecurityPolicy({
    ...base,
    capabilities: { downloads: true, network: ['https://feeds.example.com/'] },
  })
  expect(policy).toContain(
    "media-src 'self' data: blob: tosijs://downloads https://downloads.tosijs.invalid https://feeds.example.com/;"
  )
  expect(policy).toContain(
    "img-src 'self' data: blob: tosijs://downloads https://downloads.tosijs.invalid"
  )
  expect(policy).toContain(
    "connect-src 'self' tosijs://downloads https://downloads.tosijs.invalid"
  )
  // What another host sent never runs, and is never a frame.
  expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval';")
  expect(policy).toContain("frame-src 'self' blob: data:;")
  expect(contentSecurityPolicy(base)).not.toContain('tosijs://downloads')
  expect(contentSecurityPolicy(base)).not.toContain('downloads.tosijs.invalid')
})

test('a network entry that could say more than it reads is refused', () => {
  const problem = (entry: unknown) =>
    `network entry ${JSON.stringify(
      entry
    )} must be "https://" or an https prefix that ends its host with "/" (e.g. "https://example.com/"), written as the browser would write it`
  for (const entry of [
    'https://example.com',
    'http://example.com/',
    'mailto:',
    "https://example.com/ 'unsafe-inline'",
    'https://example.com/;script-src *',
    'https://*.example.com/',
    'wss://example.com/',
    7,
  ]) {
    expect(
      configProblems({ ...base, capabilities: { network: [entry] } })
    ).toEqual([problem(entry)])
  }
  expect(configProblems({ ...base, capabilities: { network: [] } })).toEqual([
    'capability "network" is a list of https prefixes, e.g. ["https://example.com/"]',
  ])
  expect(
    configProblems({
      ...base,
      capabilities: { network: ['https://', 'https://example.com:8443/api/'] },
    })
  ).toEqual([])
})

test('a device permission is declared by its reason', () => {
  expect(
    configProblems({ ...base, capabilities: { camera: true, motion: ' ' } })
  ).toEqual([
    `capability "camera" is declared by its reason, the sentence the player is shown (e.g. camera: 'Scan a code to join a friend')`,
    `capability "motion" is declared by its reason, the sentence the player is shown (e.g. motion: 'Scan a code to join a friend')`,
  ])
  expect(
    configProblems({ ...base, capabilities: { camera: 'Scan a code.' } })
  ).toEqual([])
})

test('the app’s languages: its own first, each once, as the web writes them', () => {
  const problems = (languages: unknown) =>
    configProblems({ ...base, languages } as any)
  expect(problems(undefined)).toEqual([])
  expect(problems(['fi', 'pt-BR', 'zh-Hans', 'sr-Latn-RS', 'es-419'])).toEqual(
    []
  )
  for (const none of [[], 'fi', {}])
    expect(problems(none)).toEqual([
      "languages is a list of the app's languages, its own first, e.g. ['fi', 'sv', 'en']",
    ])
  expect(problems(['fi', 'Finnish', 'pt_BR', 7, 'fi'])).toEqual([
    'language "Finnish" is not a code such as fi, pt-BR or zh-Hans',
    'language "pt_BR" is not a code such as fi, pt-BR or zh-Hans',
    'language 7 is not a code such as fi, pt-BR or zh-Hans',
    'language "fi" is listed twice',
  ])
  // Each becomes a folder's name in the app.
  for (const code of ['../../etc', 'fi/../x', 'fi\n', 'fi\u0000', '__proto__'])
    expect(problems([code])).toHaveLength(1)
})

test('a reason may be given in each of the app’s languages, its own among them', () => {
  const problems = (capabilities: any, languages?: string[]) =>
    configProblems({
      ...base,
      ...(languages ? { languages } : {}),
      capabilities,
    })
  const reasons = { fi: 'Ota kuva.', en: 'Take a picture.' }
  expect(problems({ takePhoto: reasons }, ['fi', 'sv', 'en'])).toEqual([])
  expect(
    problems({ location: { reason: reasons, background: true } }, ['fi', 'en'])
  ).toEqual([])
  expect(problems({ takePhoto: reasons })).toEqual([
    'capability "takePhoto" has a reason for each language, so the config needs its languages, e.g. languages: ["fi","en"]',
  ])
  expect(problems({ microphone: reasons }, ['sv', 'en'])).toEqual([
    'capability "microphone" has a reason in "fi", which is not one of the config\'s languages: sv, en',
    'capability "microphone" has no reason in "sv", the app\'s own language, which is shown where a language has none',
  ])
  expect(
    problems({ siri: { fi: ' ' }, library: 'music', backgroundAudio: true }, [
      'fi',
    ])
  ).toEqual(['capability "siri" has an empty reason in "fi"'])
  expect(problems({ location: { reason: {} } }, ['fi'])).toEqual([
    "location.reason is declared by its reason, the sentence the player is shown (e.g. location: 'to show the shops near you')",
  ])
  // And what goes with a good one is still checked.
  expect(
    problems({ location: { reason: reasons, always: true } }, ['fi', 'en'])
  ).toEqual(['location.always is not one of: reason, background, approximate'])
})

test('a shell is given the app’s own sentence, and a build each language’s', () => {
  const config = defineConfig({
    ...base,
    languages: ['fi', 'sv', 'en'],
    capabilities: {
      takePhoto: { fi: 'Ota kuva.', en: 'Take a picture.' },
      location: { reason: { fi: 'Reitti.', en: 'The route.' } },
      microphone: 'To hear you.',
    },
  })
  expect((shellConfig(config) as any).capabilities).toEqual({
    takePhoto: 'Ota kuva.',
    location: { reason: 'Reitti.', background: false, approximate: false },
    microphone: 'To hear you.',
  })
  expect(permissionReasons(config)).toEqual({
    takePhoto: { fi: 'Ota kuva.', en: 'Take a picture.' },
    location: { fi: 'Reitti.', en: 'The route.' },
  })
})

test('takePhoto is part of camera: one of them is declared', () => {
  expect(
    configProblems({
      ...base,
      capabilities: { camera: 'Scan a code.', takePhoto: 'Take a picture.' },
    })
  ).toEqual([
    'capability "takePhoto" is part of "camera": declare camera alone, or takePhoto alone if the page never uses the camera itself',
  ])
})

test('the fields the build reads are optional, and checked when given', () => {
  expect(
    configProblems({
      ...base,
      shortName: 'Game',
      version: '1.2.3',
      web: 'build',
      icon: {
        square: 'icon.svg',
        layered: 'AppIcon.icon',
        background: '#101820',
      },
    })
  ).toEqual([])
  expect(configProblems({ ...base, icon: 'icon.png' })).toEqual([])
  expect(
    configProblems({
      ...base,
      shortName: '',
      version: '1.2',
      web: 7,
      icon: {
        square: 'icon.svg',
        layered: 'icon.png',
        background: 'red',
        round: 'r.png',
      },
    })
  ).toEqual([
    'version "1.2" must be three numbers (e.g. "1.2.3"): the stores accept nothing else',
    'shortName is a string, or left out',
    'web is a string, or left out',
    'icon.round is not one of: square, layered, background',
    'icon.layered is the path of an Icon Composer bundle (.icon)',
    'icon.background "red" must be a colour written "#rrggbb"',
  ])
  expect(configProblems({ ...base, icon: {} })).toEqual([
    'icon is the path of a square image, or { square, layered, background }',
  ])
})

test('an app id Android cannot use is named, for an app that targets Android', () => {
  const config = { ...base, appId: 'net.tosijs.2048' }
  expect(configProblems(config)).toEqual([])
  expect(configProblems({ ...config, targets: ['web', 'android'] })).toEqual([
    'appId part "2048" starts with a digit, which Android does not allow',
  ])
})

test('appStoreId is the App Store number of the app, as digits', () => {
  expect(configProblems({ ...base, appStoreId: '1234567890' })).toEqual([])
  for (const id of ['id1234567890', '12', 1234567890]) {
    expect(configProblems({ ...base, appStoreId: id as any })).toEqual([
      `appStoreId ${JSON.stringify(
        id
      )} is the app's number in the App Store, written as a string of digits (e.g. "1234567890")`,
    ])
  }
  expect(shellConfig({ ...base, appStoreId: '1234567890' }).appStoreId).toBe(
    '1234567890'
  )
})

test('location is its reason, or { reason, background, approximate }, read in the long form', () => {
  const declare = (location: unknown) =>
    configProblems({ ...base, capabilities: { location } as any })
  expect(declare('to show the shops near you')).toEqual([])
  expect(declare({ reason: 'to record your route', background: true })).toEqual(
    []
  )
  const shape =
    "capability \"location\" is declared by its reason (location: 'to show the shops near you'), or { reason, background, approximate }, where the reason can be one for each language: location: { reason: { en: '…', fi: '…' } }"
  for (const wrong of [true, '', { background: true }, ['x']])
    expect(declare(wrong)).toEqual([shape])
  expect(declare({ reason: 'r', always: true, approximate: 'yes' })).toEqual([
    'location.always is not one of: reason, background, approximate',
    'location.approximate is true, false or left out',
  ])
  expect(
    declaredCapabilities({ ...base, capabilities: { location: 'here' } })
  ).toEqual({
    location: { reason: 'here', background: false, approximate: false },
  })
})

test('the export-compliance answer is a boolean or left out', () => {
  expect(
    configProblems({ ...base, usesNonExemptEncryption: false } as any)
  ).toEqual([])
  expect(
    configProblems({ ...base, usesNonExemptEncryption: true } as any)
  ).toEqual([])
  expect(
    configProblems({ ...base, usesNonExemptEncryption: 'no' } as any)
  ).toEqual(['usesNonExemptEncryption is true, false, or left out'])
})

test('orientation and the launch screen are checked, and the launch screen gets its defaults', () => {
  expect(configProblems({ ...base, orientation: 'portrait' } as any)).toEqual(
    []
  )
  expect(
    configProblems({ ...base, orientation: 'upside-down' } as any)
  ).toEqual(['orientation "upside-down" is one of: any, portrait, landscape'])
  // A phone and a tablet held apart (an app for one hand that is a till on an iPad).
  expect(
    configProblems({
      ...base,
      orientation: { phone: 'portrait', tablet: 'any' },
    } as any)
  ).toEqual([])
  expect(
    configProblems({ ...base, orientation: { tablet: 'landscape' } } as any)
  ).toEqual([])
  expect(
    configProblems({
      ...base,
      orientation: { phone: 'sideways', ipad: 'any' },
    } as any)
  ).toEqual([
    'orientation has phone and tablet, not ipad',
    'orientation.phone "sideways" is one of: any, portrait, landscape',
  ])
  expect(configProblems({ ...base, orientation: ['portrait'] } as any)).toEqual(
    ['orientation is one of: any, portrait, landscape, or { phone, tablet }']
  )
  const launch = (value: unknown) =>
    configProblems({ ...base, launch: value } as any)
  expect(
    launch({ background: '#101820', image: 'splash.svg', fit: 'cover' })
  ).toEqual([])
  expect(
    launch({
      background: 'navy',
      darkBackground: 'black',
      android: { background: 'white', tint: '#000000' },
      image: 'splash.gif',
      fit: 'stretch',
      size: 3,
    })
  ).toEqual([
    'launch.size is not one of: background, darkBackground, android, image, fit, width',
    'launch.background "navy" must be a colour written "#rrggbb"',
    'launch.darkBackground "black" must be a colour written "#rrggbb"',
    'launch.android.tint is not one of: background, darkBackground',
    'launch.android.background "white" must be a colour written "#rrggbb"',
    'launch.image is the path of an SVG or PNG, or false for the colour alone',
    'launch.fit "stretch" is one of: center, contain, cover',
  ])
  expect(launch({ fit: 'cover' })).toEqual([
    'launch.fit and launch.width say how to draw launch.image, which is missing',
  ])
  expect(launch({ image: 'a.png', fit: 'cover', width: 100 })).toEqual([
    "launch.width is for fit 'center'; 'cover' scales the image to the screen",
  ])
  expect(launch({ image: 'a.png', width: 4000 })).toEqual([
    "launch.width 4000 is the image's width in points, 16 to 1024",
  ])
  expect(launch({ image: false })).toEqual([])
  expect(launch({ image: false, width: 100 })).toEqual([
    'launch.fit and launch.width say how to draw launch.image, which is missing',
  ])
  expect(launch({ image: true })).toEqual([
    'launch.image is the path of an SVG or PNG, or false for the colour alone',
  ])
  const all = (background: string, text: string) => ({
    background,
    darkBackground: background,
    text,
    darkText: text,
  })
  // Said nothing of: the app's icon, and its name in what reads on the colour.
  expect(launchScreen(base)).toEqual({
    ...all('#ffffff', '#000000'),
    android: all('#ffffff', '#000000'),
    image: null,
    fit: null,
    width: null,
    name: base.name,
  })
  // The colour alone.
  expect(
    launchScreen({ ...base, launch: { image: false } } as any)
  ).toMatchObject({ image: null, name: null })
  // An image, in place of the two.
  expect(
    launchScreen({
      ...base,
      icon: { square: 'i.svg', background: '#264653' },
      launch: { image: 'logo.svg' },
    } as any)
  ).toEqual({
    ...all('#264653', '#ffffff'),
    android: all('#264653', '#ffffff'),
    image: 'logo.svg',
    fit: 'center',
    width: 200,
    name: null,
  })
  expect(
    launchScreen({ ...base, launch: { image: 'a.png', fit: 'cover' } } as any)
  ).toMatchObject({ image: 'a.png', fit: 'cover', width: null, name: null })
  expect(
    shellConfig({
      ...base,
      launch: { background: '#000000', image: 'a.svg' },
    } as any).launch
  ).toEqual({
    ...all('#000000', '#ffffff'),
    android: all('#000000', '#ffffff'),
    image: true,
    fit: 'center',
    width: 200,
    name: null,
  })
  // In dark mode, its own colour, and the name's.
  expect(
    launchScreen({
      ...base,
      launch: { background: '#F3F0FA', darkBackground: '#16131F' },
    } as any)
  ).toMatchObject({
    background: '#f3f0fa',
    darkBackground: '#16131f',
    text: '#000000',
    darkText: '#ffffff',
    name: base.name,
  })
  // Android's own, where its look differs; its dark one defaults to its own light one.
  expect(
    launchScreen({
      ...base,
      launch: {
        background: '#ccc8da',
        darkBackground: '#231c4f',
        android: { background: '#FEF7FF' },
      },
    } as any).android
  ).toMatchObject({ background: '#fef7ff', darkBackground: '#fef7ff' })
  expect(
    launchScreen({
      ...base,
      launch: {
        background: '#ccc8da',
        android: { background: '#fef7ff', darkBackground: '#141218' },
      },
    } as any).android
  ).toMatchObject({
    background: '#fef7ff',
    darkBackground: '#141218',
    darkText: '#ffffff',
  })
})

test('cleartextMedia opens plain HTTP to media alone, and only when declared', () => {
  const directive = (policy: string, name: string) =>
    policy.split('; ').find((part) => part.startsWith(name + ' ')) ?? ''
  const closed = contentSecurityPolicy({
    ...base,
    capabilities: { network: ['https://'] },
  } as any)
  expect(directive(closed, 'media-src')).not.toContain('http:')
  const open = contentSecurityPolicy({
    ...base,
    capabilities: { network: ['https://'], cleartextMedia: true },
  } as any)
  expect(directive(open, 'media-src').split(' ')).toContain('http:')
  for (const name of [
    'default-src',
    'script-src',
    'img-src',
    'connect-src',
    'font-src',
    'frame-src',
  ])
    expect(directive(open, name).split(' ')).not.toContain('http:')
  expect(
    configProblems({ ...base, capabilities: { cleartextMedia: 'yes' } } as any)
  ).toEqual(['capability "cleartextMedia" is true or left out'])
})

test('cloudFiles needs files: it says where the files folder lives', () => {
  expect(
    configProblems({ ...base, capabilities: { cloudFiles: true } })
  ).toEqual([
    'capability "cloudFiles" needs "files": it puts the files folder in iCloud',
  ])
  expect(
    configProblems({ ...base, capabilities: { files: true, cloudFiles: true } })
  ).toEqual([])
  expect(
    configProblems({
      ...base,
      capabilities: { files: 'private', cloudFiles: true },
    })
  ).toEqual([])
})

test("files is a folder the player can find (true), the app's own (private), or nothing else", () => {
  expect(
    configProblems({ ...base, capabilities: { files: 'private' } })
  ).toEqual([])
  for (const files of ['hidden', 'yes', 1, {}])
    expect(configProblems({ ...base, capabilities: { files } } as any)).toEqual(
      [
        `capability "files" is true (a folder the player can find), 'private' (the app's own, never shown), or left out`,
      ]
    )
  // cloudFiles over a files that is neither is the files problem and the cloudFiles one.
  expect(
    configProblems({
      ...base,
      capabilities: { files: 'hidden', cloudFiles: true },
    } as any)
  ).toHaveLength(2)
})

test("background audio is any audio (true), speech ('speech': paused for a prompt, not ducked), or nothing else", () => {
  expect(
    configProblems({ ...base, capabilities: { backgroundAudio: 'speech' } })
  ).toEqual([])
  expect(
    configProblems({ ...base, capabilities: { backgroundAudio: true } })
  ).toEqual([])
  for (const backgroundAudio of ['music', 'yes', 1, {}])
    expect(
      configProblems({ ...base, capabilities: { backgroundAudio } } as any)
    ).toEqual([
      `capability "backgroundAudio" is true (any audio), 'speech' (a podcast, an audiobook: paused for a spoken prompt, not ducked), or left out`,
    ])
})

// The 0.8.0 review: deviceBackup's docs promised "no size limit" and an unconditional encryption,
// which Android's Auto Backup gives neither of. Every description says the quota and the condition.
test('deviceBackup is described with Google’s 25 MB quota and encryption only from Android 9', () => {
  const { readFileSync } = require('node:fs')
  const read = (path: string) =>
    readFileSync(new URL(path, import.meta.url), 'utf8')
  const descriptions = {
    'config.tjs': read('./config.tjs')
      .split('\n')
      .find((line: string) => line.startsWith('| `deviceBackup`')),
    'index.d.ts': /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*deviceBackup\?:/.exec(
      read('./index.d.ts')
    )?.[1],
    'CAPABILITIES.md': read('../CAPABILITIES.md')
      .split('\n')
      .find((line: string) => line.startsWith('| `deviceBackup` | the')),
    'CHANGELOG.md': /- `capabilities\.deviceBackup`[\s\S]*?(?=\n- |\n#)/.exec(
      read('../CHANGELOG.md')
    )?.[0],
  }
  for (const [file, text] of Object.entries(descriptions)) {
    expect(text, `${file} describes deviceBackup`).toBeTruthy()
    const flat = text!.replace(/\s*\*?\s*\n\s*\*?\s*/g, ' ')
    expect(flat, file).toContain('25 MB')
    expect(flat, file).toContain('Android 9 and later, where one is set')
    expect(flat, file).not.toMatch(/no size limit(?! of)/)
  }
})
