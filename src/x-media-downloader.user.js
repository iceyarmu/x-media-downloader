// ==UserScript==
// @name         x-media-downloader
// @namespace    https://github.com/iceyarmu/x-media-downloader
// @version      1.3.3
// @updateURL    https://raw.githubusercontent.com/iceyarmu/x-media-downloader/main/src/x-media-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/iceyarmu/x-media-downloader/main/src/x-media-downloader.user.js
// @description  依书签顺序下载媒体、点赞并移除书签
// @license      MIT
// @match        https://x.com/*
// @noframes
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_download
// @grant        unsafeWindow
// ==/UserScript==

// Media selection and TweetResultByRestId parameters adapted from Twitter/X Media Downloader.
// Copyright © 2024 - 2025 ChinaGodMan & molanp,Inc. MIT license.
(() => {
    'use strict'

    const onHistory = () => /^\/i\/history\/?$/.test(location.pathname)
    let controller
    function sleep(ms) {
        const signal = controller.signal
        signal.throwIfAborted()
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                signal.removeEventListener('abort', cancel)
                resolve()
            }, ms)
            function cancel() {
                clearTimeout(timer)
                reject(signal.reason)
            }
            signal.addEventListener('abort', cancel, { once: true })
        })
    }
    const tweets = new Map()
    let loadingPages = 0
    const bookmarkQuery = /\/graphql\/[^/]+\/(?:Bookmarks(?:All)?|BookmarkTimeline)(?:\?|$)/
    // Use the same media metadata X just loaded. Its single-post query is a fallback
    // for an already-cached timeline or a different timeline transport.
    const xhr = unsafeWindow.XMLHttpRequest.prototype
    const originalOpen = xhr.open
    xhr.open = function (method, url, ...args) {
        if (bookmarkQuery.test(String(url))) {
            this.addEventListener('loadstart', () => { loadingPages++ }, { once: true })
            this.addEventListener('loadend', () => { loadingPages-- }, { once: true })
            this.addEventListener('load', () => {
                if (!onHistory()) return
                try {
                    collectTweets(this.responseType === 'json' ? this.response : JSON.parse(this.responseText))
                } catch { /* The detail query can recover missing metadata. */ }
            }, { once: true })
        }
        return originalOpen.call(this, method, url, ...args)
    }

    function collectTweets(value) {
        if (!value || typeof value !== 'object') return
        if (value.rest_id && value.legacy && value.core?.user_results) {
            tweets.set(value.rest_id, value)
            return
        }
        Object.values(value).forEach(collectTweets)
    }

    async function getTweet(id) {
        if (tweets.has(id)) return tweets.get(id)
        let base_url = `https://x.com/i/api/graphql/2ICDjqPd81tulZcYrtpTuQ/TweetResultByRestId`
        let variables = {
            'tweetId': id,
            'with_rux_injections': false,
            'includePromotedContent': true,
            'withCommunity': true,
            'withQuickPromoteEligibilityTweetFields': true,
            'withBirdwatchNotes': true,
            'withVoice': true,
            'withV2Timeline': true
        }
        let features = {
            'articles_preview_enabled': true,
            'c9s_tweet_anatomy_moderator_badge_enabled': true,
            'communities_web_enable_tweet_community_results_fetch': false,
            'creator_subscriptions_quote_tweet_preview_enabled': false,
            'creator_subscriptions_tweet_preview_api_enabled': false,
            'freedom_of_speech_not_reach_fetch_enabled': true,
            'graphql_is_translatable_rweb_tweet_is_translatable_enabled': true,
            'longform_notetweets_consumption_enabled': false,
            'longform_notetweets_inline_media_enabled': true,
            'longform_notetweets_rich_text_read_enabled': false,
            'premium_content_api_read_enabled': false,
            'profile_label_improvements_pcf_label_in_post_enabled': true,
            'responsive_web_edit_tweet_api_enabled': false,
            'responsive_web_enhance_cards_enabled': false,
            'responsive_web_graphql_exclude_directive_enabled': false,
            'responsive_web_graphql_skip_user_profile_image_extensions_enabled': false,
            'responsive_web_graphql_timeline_navigation_enabled': false,
            'responsive_web_grok_analysis_button_from_backend': false,
            'responsive_web_grok_analyze_button_fetch_trends_enabled': false,
            'responsive_web_grok_analyze_post_followups_enabled': false,
            'responsive_web_grok_image_annotation_enabled': false,
            'responsive_web_grok_share_attachment_enabled': false,
            'responsive_web_grok_show_grok_translated_post': false,
            'responsive_web_jetfuel_frame': false,
            'responsive_web_media_download_video_enabled': false,
            'responsive_web_twitter_article_tweet_consumption_enabled': true,
            'rweb_tipjar_consumption_enabled': true,
            'rweb_video_screen_enabled': false,
            'standardized_nudges_misinfo': true,
            'tweet_awards_web_tipping_enabled': false,
            'tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled': true,
            'tweetypie_unmention_optimization_enabled': false,
            'verified_phone_label_enabled': false,
            'view_counts_everywhere_api_enabled': true
        }
        let url = encodeURI(`${base_url}?variables=${JSON.stringify(variables)}&features=${JSON.stringify(features)}`)
        let cookies = Object.fromEntries(document.cookie.split(';').map(pair => pair.trim().split(/=(.*)/s)))
        const headers = {
            'authorization': 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA',
            'x-twitter-active-user': 'yes',
            'x-twitter-client-language': cookies.lang,
            'x-csrf-token': cookies.ct0
        }
        const response = await fetch(url, { headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) })
        if (!response.ok) throw new Error(`读取帖子失败 (HTTP ${response.status})`)
        const json = await response.json()
        const result = json.data?.tweetResult?.result
        const tweet = result?.tweet || result
        if (tweet?.rest_id !== id) throw new Error(json.errors?.[0]?.message || '无法读取该帖子')
        return tweet
    }
    async function mediaTasks(post, id) {
        const quoted = post.quoted_status_result?.result
        let quote = quoted?.tweet || quoted
        if (!quote?.legacy && post.legacy?.quoted_status_id_str) {
            quote = await getTweet(post.legacy.quoted_status_id_str)
        }
        if (!quote?.legacy && (post.legacy?.is_quote_status || post.quoted_status_result))
            throw new Error('无法读取引用帖子')
        const sources = quote ? [post, quote] : [post]
        const files = []
        const seen = new Set()
        for (const source of sources) {
            const user = source.core?.user_results?.result
            const name = user?.core?.name || user?.legacy?.name || 'unknown'
            const handle = user?.core?.screen_name || user?.legacy?.screen_name || 'unknown'
            const date = new Date(source.legacy?.created_at)
            const stamp = Number.isFinite(+date) ? date.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-') : id
            const prefix = `twitter_${name}(@${handle})_${stamp}_${id}`.replace(/[\\/|<>*?:"\u0000-\u001f]/g, '_').slice(0, 150)
            const legacy = source.legacy
            const media = legacy?.extended_entities?.media || legacy?.entities?.media || []
            if (!media.length && (typeof legacy?.full_text !== 'string' || !legacy.entities))
                throw new Error('帖子详情不完整，无法确认媒体')
            if (!media.length && source.card) throw new Error('无法确认链接卡片中的媒体')
            for (const item of media) {
                const photo = item.type === 'photo'
                const url = photo && item.media_url_https ? item.media_url_https + ':orig'
                    : item.video_info?.variants?.filter(v => v.content_type === 'video/mp4')
                        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0]?.url
                if (!url) throw new Error('媒体缺少原图或 MP4 地址')
                const key = item.media_key || item.id_str || new URL(url).pathname
                if (seen.has(key)) continue
                seen.add(key)
                const ext = new URL(url).pathname.match(/\.(\w+)(?::orig)?$/)?.[1] || (photo ? 'jpg' : 'mp4')
                files.push({ key, url, prefix, type: item.type.replace('animated_', ''), ext })
            }
        }
        return files.map((f, i) => ({
            key: f.key,
            url: f.url,
            name: `${f.prefix}_${f.type}${files.length > 1 ? '-' + i : ''}.${f.ext}`
        }))
    }

    function saveFile(url, name) {
        const signal = controller.signal
        signal.throwIfAborted()
        let request
        let cancel
        return new Promise((resolve, reject) => {
            cancel = () => {
                reject(signal.reason)
                request?.abort?.()
            }
            signal.addEventListener('abort', cancel, { once: true })
            request = GM_download({
                url, name, saveAs: false, onload: resolve,
                ontimeout: () => reject(new Error('保存文件超时')),
                onerror: e => reject(new Error(e?.details?.current || e?.error || '保存文件失败'))
            })
        }).finally(() => signal.removeEventListener('abort', cancel))
    }

    async function download(id, report) {
        const files = await withRetries('读取媒体', report, async () => {
            try { return await mediaTasks(await getTweet(id), id) }
            catch (error) {
                tweets.delete(id)
                throw error
            }
        })
        const storageKey = 'saved_media:' + id
        const saved = new Set(GM_getValue(storageKey, []))
        for (const [i, file] of files.entries()) {
            if (saved.has(file.key)) continue
            await withRetries(`保存文件 ${i + 1}/${files.length} · ${file.name}`, report,
                () => saveFile(file.url, file.name))
            saved.add(file.key)
            GM_setValue(storageKey, [...saved])
        }
    }

    class DownloadFailed extends Error {}

    async function withRetries(stage, report, operation) {
        for (let attempt = 0; ; attempt++) {
            checkPage()
            const label = `第 ${attempt + 1}/3 次 · `
            report(label + stage)
            try {
                return await operation()
            } catch (error) {
                checkPage()
                if (attempt === 2) throw new DownloadFailed(`${stage} · 连续失败 3 次 · ${error.message}`)
                report(`${stage} · ${error.message} · 即将进行第 ${attempt + 2}/3 次尝试`)
                await sleep(1000 * 2 ** attempt)
            }
        }
    }

    const selectedTab = () => document.querySelector('main [role="tab"][aria-selected="true"]')
    function checkPage() {
        controller.signal.throwIfAborted()
        const tab = selectedTab()
        if (!onHistory() || tab?.pathname?.replace(/\/$/, '') !== '/i/history')
            throw new Error('已离开书签列表')
    }

    const bookmarkColumn = () => document.querySelector('main [data-testid="primaryColumn"]') || document.querySelector('main')
    const region = () => bookmarkColumn()?.querySelector('section[aria-labelledby], [role="region"]')
    const rows = () => Array.from(region()?.querySelectorAll('article') || [])
    const postId = row => row.querySelector('a[href*="/status/"] time')?.closest('a')?.pathname.match(/\/status\/(\d+)\/?$/)?.[1]
    const findRow = id => rows().find(row => postId(row) === id)
    const action = (id, testId) => findRow(id)?.querySelector(`[role="group"] button[data-testid="${testId}"]`)

    async function waitFor(read, error, check = checkPage) {
        const until = Date.now() + 20000
        do {
            check()
            const result = read()
            if (result) return result
            await sleep(150)
        } while (Date.now() < until)
        throw new Error(error)
    }

    // Correlate the site's own mutation with its post ID. React may switch the
    // button optimistically even when the server subsequently rejects the action.
    let expected
    function matchesPost(body, id) {
        if (typeof body !== 'string' || !body.includes(id)) return false
        try { return JSON.parse(body)?.variables?.tweet_id === id }
        catch { return false }
    }

    function confirm(request, status, json) {
        if (status !== 200 || json?.errors?.length || !json?.data)
            request.error = new Error(json?.errors?.[0]?.message || `X 未确认操作 (HTTP ${status})`)
        else request.success = true
    }

    const pageFetch = unsafeWindow.fetch
    unsafeWindow.fetch = function (input, init) {
        const url = String(input?.url || input)
        const request = expected
        const isAction = request && url.split('?')[0].endsWith('/' + request.operation)
        const body = isAction && !init?.body && input?.clone ? input.clone().text().catch(() => '') : init?.body
        const result = pageFetch.apply(this, arguments)
        const isBookmarkPage = onHistory() && bookmarkQuery.test(url)
        if (isAction || isBookmarkPage) {
            if (isBookmarkPage) loadingPages++
            result.then(async response => {
                const copy = response.clone()
                if (!isAction) collectTweets(await copy.json())
                else if (matchesPost(await body, request.id)) confirm(request, copy.status, await copy.json())
            }).catch(() => { /* Missing confirmation is handled by the action timeout. */ })
                .finally(() => { if (isBookmarkPage) loadingPages-- })
        }
        return result
    }

    const send = xhr.send
    xhr.send = function (body) {
        const request = expected
        if (request && matchesPost(body, request.id)) {
            this.addEventListener('loadend', () => {
                if (expected !== request || !this.responseURL.split('?')[0].endsWith('/' + request.operation)) return
                try {
                    const json = this.responseType === 'json' ? this.response : JSON.parse(this.responseText)
                    confirm(request, this.status, json)
                } catch (e) { request.error = e }
            }, { once: true })
        }
        return send.call(this, body)
    }

    async function clickAction(id, testId, operation) {
        checkPage()
        const button = action(id, testId)
        if (!button || button.disabled) throw new Error('当前帖子的操作按钮不可用')
        const request = { id, operation }
        expected = request
        try {
            button.click()
            await waitFor(() => {
                if (request.error) throw request.error
                return request.success
            }, '未收到 X 对当前操作的成功确认，请刷新后核对帖子状态')
        } finally { expected = null }
    }

    function historyIds() {
        const ids = GM_getValue('download_history', [])
        if (!Array.isArray(ids)) throw new Error('Storage 中的 download_history 应为帖子 ID 数组')
        return ids
    }

    function watchDownloadHistory() {
        const style = document.createElement('style')
        style.textContent = `
            .tmd-down.download[data-xmd-downloaded] g.download { display: none }
            .tmd-down.download[data-xmd-downloaded] g.completed { display: unset }
            [data-xmd-marker] { display: inline-flex; align-items: center; margin-inline-start: 12px }
        `
        document.head.append(style)
        let downloaded = new Set(historyIds())
        let scheduled = false
        function render() {
            scheduled = false
            for (const row of document.querySelectorAll('article')) {
                const group = row.querySelector('[role="group"]:has(button[data-testid="like"], button[data-testid="unlike"])')
                if (!group) continue
                const known = downloaded.has(postId(row))
                const original = group.querySelector('.tmd-down')
                if (original) original.toggleAttribute('data-xmd-downloaded', known)
                const marker = group.querySelector('[data-xmd-marker]')
                if (!known || original) {
                    marker?.remove()
                } else if (!marker) {
                    const icon = document.createElement('span')
                    icon.setAttribute('data-xmd-marker', '')
                    icon.setAttribute('role', 'img')
                    icon.setAttribute('aria-label', '已下载')
                    icon.title = '已下载'
                    icon.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><path d="M3,14 v5 q0,2 2,2 h14 q2,0 2,-2 v-5 M7,10 l3,4 q1,1 2,0 l8,-11" fill="none" stroke="#1DA1F2" stroke-width="2" stroke-linecap="round"/></svg>'
                    group.append(icon)
                }
            }
        }
        function schedule() {
            if (!scheduled) {
                scheduled = true
                requestAnimationFrame(render)
            }
        }
        GM_addValueChangeListener('download_history', (_key, _old, ids) => {
            downloaded = new Set(ids || [])
            schedule()
        })
        new MutationObserver(schedule).observe(document.body, {
            childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'data-testid']
        })
        render()
    }

    async function processPost(id, report) {
        const history = historyIds()
        const recorded = history.includes(id)
        const legacy = findRow(id)?.querySelector('[role="group"] .tmd-down.completed')
        if (!recorded && !legacy) {
            if (GM_getValue('pending_like', '') !== id) {
                await download(id, report)
                GM_setValue('pending_like', id)
            }
            checkPage()
            report('确认喜欢状态')
            if (!action(id, 'unlike')) await clickAction(id, 'like', 'FavoriteTweet')
        }
        checkPage()
        if (!recorded) GM_setValue('download_history', [...historyIds(), id])
        GM_deleteValue('saved_media:' + id)
        if (GM_getValue('pending_like', '') === id) GM_setValue('pending_like', '')
        report(recorded || legacy ? '已有下载记录，正在移除书签' : '正在移除书签')
        await clickAction(id, 'removeBookmark', 'DeleteBookmark')
    }

    const resumeKey = 'x-media-downloader:refresh'
    let failures = new Map()
    let lastFailure
    function advanceTimeline() {
        let container = region() || bookmarkColumn()
        while (container && container !== document.body && container !== document.documentElement) {
            if (container.scrollHeight > container.clientHeight &&
                /^(auto|scroll)$/.test(getComputedStyle(container).overflowY)) break
            container = container.parentElement
        }
        const nested = container && container !== document.body && container !== document.documentElement
        const viewport = nested ? container.clientHeight : window.innerHeight
        const scroller = nested ? container : window
        const element = nested ? container : document.scrollingElement
        const before = element.scrollTop
        scroller.scrollBy({ top: Math.max(1, Math.floor(viewport * 0.7)), behavior: 'instant' })
        return { moved: element.scrollTop > before, atEnd: element.scrollTop + viewport >= element.scrollHeight - 2 }
    }

    async function nextBookmark(removed, count, verifying) {
        let deadline = Date.now() + 30000
        let onlyFailuresAtEnd = false
        let emptySince = 0
        let lastScroll = 0
        show(`已处理 ${count} 条 · ${verifying ? '正在复核书签列表' : '正在读取书签'}`)
        while (Date.now() < deadline) {
            checkPage()
            const mounted = rows()
            for (const row of mounted) {
                const id = postId(row)
                if (!id) throw new Error('无法识别当前帖子的 ID')
                if (!removed.has(id) && !failures.has(id)) return { id, row, atTail: row === mounted[mounted.length - 1] }
            }
            const column = bookmarkColumn()
            const busy = loadingPages > 0 || column?.querySelector('[role="progressbar"], [aria-busy="true"]')
            const empty = !mounted.length && !busy && column?.querySelector('[data-testid="emptyState"]')
            if (empty) {
                if (!emptySince) emptySince = Date.now()
                if (Date.now() - emptySince >= 2500) {
                    if (!removed.size) return { empty: true }
                    return { refresh: true }
                }
            } else emptySince = 0

            if ((removed.size || failures.size) && Date.now() - lastScroll >= 700) {
                show(`已处理 ${count} 条 · 正在等待书签列表加载`)
                // Move by less than a viewport so virtual rows between pages
                // get a chance to mount before we advance again.
                const position = advanceTimeline()
                if (position.moved) deadline = Date.now() + 30000
                onlyFailuresAtEnd = position.atEnd && !busy && mounted.length > 0 &&
                    mounted.every(row => failures.has(postId(row))) && !column?.querySelector('[data-testid="retry"]')
                lastScroll = Date.now()
            }
            await sleep(150)
        }
        if (removed.size || (failures.size && !verifying)) return { refresh: true }
        if (verifying && onlyFailuresAtEnd && loadingPages === 0) return { empty: true }
        throw new Error('书签列表加载超时，未能确认是否还有书签')
    }

    async function run(count, verifying) {
        await waitFor(selectedTab, '书签标签未加载', () => {
            if (!onHistory()) throw new Error('已离开书签页')
        })
        checkPage()
        window.scrollTo({ top: 0, behavior: 'instant' })
        // Allow X's virtual timeline to mount the top rows after jumping up.
        await sleep(500)
        const removed = new Set()
        while (true) {
            const next = await nextBookmark(removed, count, verifying)
            if (next.empty) {
                show(`本轮结束 · 成功处理 ${count} 条`)
                return
            }
            if (next.refresh) {
                show(`已处理 ${count} 条 · 正在重新载入书签，复核剩余帖子`)
                sessionStorage.setItem(resumeKey, JSON.stringify({ count, failures: [...failures], time: Date.now() }))
                location.reload()
                return
            }
            const { id } = next
            const report = message => show(`已处理 ${count} 条 · 当前帖子 ${id}\n${message}`)
            try {
                // Bring each post near the viewport before removing it, so X
                // can trigger its next-page observer while the row still exists.
                next.row.scrollIntoView({ block: next.atTail ? 'start' : 'nearest', behavior: 'instant' })
                if (next.atTail) {
                    // Give the sentinel a layout pass before a fast history hit
                    // can remove the final row and collapse the timeline.
                    await sleep(250)
                    checkPage()
                }
                if (!action(id, 'removeBookmark')) throw new Error('未找到已加入书签按钮')
                await processPost(id, report)
            } catch (e) {
                if (e instanceof DownloadFailed) {
                    lastFailure = [id, e.message]
                    failures.set(id, e.message)
                    continue
                }
                throw new Error(`帖子 ${id} · ${e.message}`)
            }
            count++
            removed.add(id)
        }
    }

    let panel, button, status
    function show(message, error = false) {
        status.textContent = message
        if (failures.size) {
            const [id, reason] = lastFailure
            status.textContent += `\n下载失败已跳过 ${failures.size} 条 · 最近帖子 ${id}\n${reason}`
        }
        status.style.color = error ? '#ffaaa5' : failures.size ? '#ffd293' : '#fff'
    }
    async function start(count = 0, verifying = false, previousFailures = []) {
        if (controller) return
        controller = new AbortController()
        failures = new Map(previousFailures)
        lastFailure = previousFailures.at(-1)
        button.textContent = '正在下载中'
        button.title = '点击停止执行'
        try {
            await navigator.locks.request('x-media-downloader', { ifAvailable: true }, async lock => {
                if (!lock) throw new Error('另一个标签页正在处理书签')
                controller.signal.throwIfAborted()
                await run(count, verifying)
            })
        } catch (error) {
            if (controller.signal.aborted) show('已手动停止')
            else show('已停止 · ' + error.message, true)
        } finally {
            controller = null
            button.textContent = '开始下载流程'
            button.title = ''
        }
    }

    function mount() {
        watchDownloadHistory()
        panel = document.createElement('aside')
        panel.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:2147483647;max-width:min(420px,90vw);background:#17212b;color:#fff;padding:10px 14px;border-radius:12px;font:14px/1.5 system-ui;box-shadow:0 2px 12px #0004'
        status = document.createElement('div')
        status.setAttribute('role', 'status')
        status.style.cssText = 'white-space:pre-line;overflow-wrap:anywhere'
        button = document.createElement('button')
        button.textContent = '开始下载流程'
        button.style.cssText = 'border:0;border-radius:18px;padding:7px 14px;background:#fff;color:#17212b;font:inherit;cursor:pointer'
        button.onclick = () => {
            if (!controller) return start()
            sessionStorage.removeItem(resumeKey)
            controller.abort()
        }
        panel.append(status, button)
        document.body.append(panel)
        const update = () => { panel.hidden = !onHistory() }
        update()
        setInterval(update, 350)
        const resume = JSON.parse(sessionStorage.getItem(resumeKey) || 'null')
        sessionStorage.removeItem(resumeKey)
        if (resume && onHistory() && Date.now() - resume.time < 60000) start(resume.count, true, resume.failures)
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true })
    else mount()
})()
