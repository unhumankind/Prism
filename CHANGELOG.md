# Changelog

## [0.53.0](https://github.com/unhumankind/Prism/compare/v0.52.0...v0.53.0) (2026-12-26)


### Added

* **desktop:** open prism:// links in the app ([#770](https://github.com/unhumankind/Prism/issues/770)) ([b3f7998](https://github.com/unhumankind/Prism/commit/b3f7998b75d911d958e39e27483d50b7e347ff37)), closes [#774](https://github.com/unhumankind/Prism/issues/774)
* **store:** push only the store changes Prism wrote on this machine ([#779](https://github.com/unhumankind/Prism/issues/779)) ([3f32522](https://github.com/unhumankind/Prism/commit/3f325222a568b88042e983ecd905ab8bee49e47f))


### Fixed

* clone SSH repositories that are registered without their user ([#781](https://github.com/unhumankind/Prism/issues/781)) ([110602c](https://github.com/unhumankind/Prism/commit/110602cb978de2310903795ead6621791faa9b85))
* **desktop:** let a link open an editable window that keeps its page ([#782](https://github.com/unhumankind/Prism/issues/782)) ([1685483](https://github.com/unhumankind/Prism/commit/168548300e93e7fe483126bc05da6dfce135a4e6))
* **review:** add a workspace over a kept empty store clone safely ([#783](https://github.com/unhumankind/Prism/issues/783)) ([9a29f05](https://github.com/unhumankind/Prism/commit/9a29f05a05d2ad32b97ec289176f6a5643e43d33)), closes [#584](https://github.com/unhumankind/Prism/issues/584) [#585](https://github.com/unhumankind/Prism/issues/585) [#586](https://github.com/unhumankind/Prism/issues/586)

## [0.52.0](https://github.com/unhumankind/Prism/compare/v0.51.0...v0.52.0) (2026-12-25)


### Added

* **desktop:** build the local alpha of the desktop app ([#757](https://github.com/unhumankind/Prism/issues/757)) ([296c97b](https://github.com/unhumankind/Prism/commit/296c97bfbe6509f97ae657b19c0fb7e31d61e3c7))
* **desktop:** keep a closed app in the menu bar and open places without a reload ([#767](https://github.com/unhumankind/Prism/issues/767)) ([2b1fbe0](https://github.com/unhumankind/Prism/commit/2b1fbe0c334fa09ab8051827d8f80dba37f32cd3))
* switch Claude Code and Codex to a pull request's preview and back ([#765](https://github.com/unhumankind/Prism/issues/765)) ([f8712e8](https://github.com/unhumankind/Prism/commit/f8712e8fc3ff4d83f912f2078f3db624af9d4543)), closes [#762](https://github.com/unhumankind/Prism/issues/762) [#764](https://github.com/unhumankind/Prism/issues/764)


### Fixed

* keep a settings save's push unsigned and its new branch new ([#771](https://github.com/unhumankind/Prism/issues/771)) ([abaf3d6](https://github.com/unhumankind/Prism/commit/abaf3d6482e0a6247f689bc2fdce9ccea7ae63c7)), closes [#561](https://github.com/unhumankind/Prism/issues/561) [#562](https://github.com/unhumankind/Prism/issues/562)
* let a pause apply after a session's own read took its answer ([#772](https://github.com/unhumankind/Prism/issues/772)) ([de79fde](https://github.com/unhumankind/Prism/commit/de79fde9b1d3858c750fc71a045b16a6897ed6e4)), closes [#682](https://github.com/unhumankind/Prism/issues/682)
* never register a repository without its remote when Git cannot read it ([#777](https://github.com/unhumankind/Prism/issues/777)) ([4a321d5](https://github.com/unhumankind/Prism/commit/4a321d5857d5c3062a5e9cd346bc9011dddb9584))
* say why a preview reads no records in a project without a record store ([#775](https://github.com/unhumankind/Prism/issues/775)) ([034eebd](https://github.com/unhumankind/Prism/commit/034eebdd7b8185cea7dc1e475b694789ba7e814c)), closes [#762](https://github.com/unhumankind/Prism/issues/762)

## [0.51.0](https://github.com/unhumankind/Prism/compare/v0.50.0...v0.51.0) (2026-12-24)


### Added

* add work-item Inbox tab to initiative and slice pages ([#758](https://github.com/unhumankind/Prism/issues/758)) ([6ccc07b](https://github.com/unhumankind/Prism/commit/6ccc07b5db8748e9485510d406d55b63f81c3e4a))
* redesign Attention inbox grouping and add team addressing ([8f4cad9](https://github.com/unhumankind/Prism/commit/8f4cad9ae0149d7a3f14bceb6257f6bffc7b5a50))


### Fixed

* **antigravity:** match simultaneous identical calls to their conversations in order ([#759](https://github.com/unhumankind/Prism/issues/759)) ([225990d](https://github.com/unhumankind/Prism/commit/225990ddd72418a3e9674109355eb3b5f4acdc5a)), closes [#749](https://github.com/unhumankind/Prism/issues/749)
* **notes:** store where a note goes together with the note ([#756](https://github.com/unhumankind/Prism/issues/756)) ([7d996f8](https://github.com/unhumankind/Prism/commit/7d996f86d8f6fcf18e9f2c4bcd0a380d9cd7045e)), closes [#755](https://github.com/unhumankind/Prism/issues/755)
* **store-sync:** start a busy-lock retry as soon as the failed sync ends, and treat Windows lock refusals as busy ([#761](https://github.com/unhumankind/Prism/issues/761)) ([939d105](https://github.com/unhumankind/Prism/commit/939d105d61f89dadd01c800a46b1a7f3206de1bc))
* **store-sync:** sync again when another Git process holds a lock file for a moment ([#760](https://github.com/unhumankind/Prism/issues/760)) ([9819288](https://github.com/unhumankind/Prism/commit/9819288757cab263391d87657b5dbfca88b890d3))

## [0.50.0](https://github.com/unhumankind/Prism/compare/v0.49.0...v0.50.0) (2026-12-21)


### ⚠ BREAKING CHANGES

* run Claude and Antigravity workflow tools via CLI while keeping wait/verify and Codex on MCP

### Added

* run Claude and Antigravity workflow tools via CLI while keeping wait/verify and Codex on MCP ([e1ccc43](https://github.com/unhumankind/Prism/commit/e1ccc43687e91416b5531fdde1e4d174b4a35495))


### Fixed

* **store-compat:** read again while waiting for a sync, and count a clone as synced whatever .prism-sync holds ([#743](https://github.com/unhumankind/Prism/issues/743)) ([c60a64a](https://github.com/unhumankind/Prism/commit/c60a64a76094f0a73a85aad21ff94e9be2ea1ac3))

## [0.49.0](https://github.com/unhumankind/Prism/compare/v0.48.0...v0.49.0) (2026-12-20)


### Added

* check on every pull request that the latest release and the build share a store, with samples packed one file per record kind ([#741](https://github.com/unhumankind/Prism/issues/741)) ([257b809](https://github.com/unhumankind/Prism/commit/257b80972936f0adb4f76669f6c87a2c21933b0e))

## [0.48.0](https://github.com/unhumankind/Prism/compare/v0.47.3...v0.48.0) (2026-12-20)


### Added

* check on every pull request that the latest release and the build share a store safely ([#735](https://github.com/unhumankind/Prism/issues/735)) ([2974a5d](https://github.com/unhumankind/Prism/commit/2974a5d243e56cf0cace05da1c136c8431d7fd98))

## [0.47.3](https://github.com/unhumankind/Prism/compare/v0.47.2...v0.47.3) (2026-12-17)


### Documentation

* restructure user guide into focused topic pages ([1721444](https://github.com/unhumankind/Prism/commit/1721444edd9366880fd0f225796b42c1d8942d31))

## [0.47.2](https://github.com/unhumankind/Prism/compare/v0.47.1...v0.47.2) (2026-12-15)


### Fixed

* **notes:** open the reply box even when the notes redraw while it waits for the reply's targets ([#725](https://github.com/unhumankind/Prism/issues/725)) ([9e2bb13](https://github.com/unhumankind/Prism/commit/9e2bb133078755f8e24f1f1b3286c633a7d1ca61)), closes [#580](https://github.com/unhumankind/Prism/issues/580)
* **review:** rotate the Prism mark to match the GitHub banner ([#732](https://github.com/unhumankind/Prism/issues/732)) ([53aaa0e](https://github.com/unhumankind/Prism/commit/53aaa0e6f8bf69130a86797b26039f33969177da))


### Documentation

* load the README pictures from the design/logo-lab branch ([#731](https://github.com/unhumankind/Prism/issues/731)) ([d417bc6](https://github.com/unhumankind/Prism/commit/d417bc644a54694438fd9284a844a9d46b21fe4e)), closes [#727](https://github.com/unhumankind/Prism/issues/727)

## [0.47.1](https://github.com/RumyantsevMichael/Prism/compare/v0.47.0...v0.47.1) (2026-12-12)


### Fixed

* close an older test approval with a reason that says why ([#719](https://github.com/RumyantsevMichael/Prism/issues/719)) ([7bde549](https://github.com/RumyantsevMichael/Prism/commit/7bde5495ca950846c245ab019eec31d85e978362)), closes [#666](https://github.com/RumyantsevMichael/Prism/issues/666)
* keep workflow skill under Antigravity 24 KB limit and fix dev marketplace symlinks ([#722](https://github.com/RumyantsevMichael/Prism/issues/722)) ([c355446](https://github.com/RumyantsevMichael/Prism/commit/c35544665dcc1e11aebada4219f9b68440542e10))
* **notes:** give a held reply only once when two reads race ([#720](https://github.com/RumyantsevMichael/Prism/issues/720)) ([af5c2eb](https://github.com/RumyantsevMichael/Prism/commit/af5c2eb9000e4ea785bbf36cf1c551fddc78d530)), closes [#716](https://github.com/RumyantsevMichael/Prism/issues/716)

## [0.47.0](https://github.com/RumyantsevMichael/Prism/compare/v0.46.0...v0.47.0) (2026-12-12)


### Added

* add Google Antigravity harness support ([#715](https://github.com/RumyantsevMichael/Prism/issues/715)) ([a60be58](https://github.com/RumyantsevMichael/Prism/commit/a60be58eff0b9f620c583a1d5157d791072ae12d))
* **review:** answer and reply on notes in one press ([#718](https://github.com/RumyantsevMichael/Prism/issues/718)) ([d570487](https://github.com/RumyantsevMichael/Prism/commit/d570487c7518a6f10af805972162f46dee5caa8d)), closes [#665](https://github.com/RumyantsevMichael/Prism/issues/665) [#716](https://github.com/RumyantsevMichael/Prism/issues/716)


### Fixed

* **store:** keep the read cache right when HEAD is unusual ([#699](https://github.com/RumyantsevMichael/Prism/issues/699)) ([94bfc36](https://github.com/RumyantsevMichael/Prism/commit/94bfc36679a9300055e7c2cae1a96daccda22747)), closes [#692](https://github.com/RumyantsevMichael/Prism/issues/692) [#693](https://github.com/RumyantsevMichael/Prism/issues/693)

## [0.46.0](https://github.com/RumyantsevMichael/Prism/compare/v0.45.0...v0.46.0) (2026-12-11)


### Added

* **skills:** open the Prism app with /prism:open ([#709](https://github.com/RumyantsevMichael/Prism/issues/709)) ([99f244f](https://github.com/RumyantsevMichael/Prism/commit/99f244fcd94ce1f22df9c69eb5d2d643b08a1667))


### Fixed

* name store files in format migration runs by store location ([#701](https://github.com/RumyantsevMichael/Prism/issues/701)) ([1fbbd30](https://github.com/RumyantsevMichael/Prism/commit/1fbbd30223a1b03d2ff6e9734c637c2ebef94766)), closes [#698](https://github.com/RumyantsevMichael/Prism/issues/698)


### Documentation

* match the README's light and dark screenshots to their slots ([#714](https://github.com/RumyantsevMichael/Prism/issues/714)) ([e9e78c2](https://github.com/RumyantsevMichael/Prism/commit/e9e78c22bd337f4f4fc6fa69e60b592d2c4a0f01)), closes [#710](https://github.com/RumyantsevMichael/Prism/issues/710)
* rewrite the README around requirements and decisions ([#711](https://github.com/RumyantsevMichael/Prism/issues/711)) ([bfcee30](https://github.com/RumyantsevMichael/Prism/commit/bfcee304e866d1d8b00b67a81abe97297e9734ac)), closes [#710](https://github.com/RumyantsevMichael/Prism/issues/710)

## [0.45.0](https://github.com/RumyantsevMichael/Prism/compare/v0.44.0...v0.45.0) (2026-12-11)


### Added

* derive component dependencies automatically ([#689](https://github.com/RumyantsevMichael/Prism/issues/689)) ([b4f055d](https://github.com/RumyantsevMichael/Prism/commit/b4f055d7dfbe61227cd9a6186c8445947d6efb63))
* resolve every gate through one shared mechanism ([#676](https://github.com/RumyantsevMichael/Prism/issues/676)) ([58d65b4](https://github.com/RumyantsevMichael/Prism/commit/58d65b42decb61ed07f4b2815b45acbe924952e3))
* **review:** show a store document's changes in the side panel ([#681](https://github.com/RumyantsevMichael/Prism/issues/681)) ([7eef7df](https://github.com/RumyantsevMichael/Prism/commit/7eef7df59f0fec52db11092ba818e1931ac2b8fe))
* **store:** keep the personal server fast on a large store ([#695](https://github.com/RumyantsevMichael/Prism/issues/695)) ([9b18693](https://github.com/RumyantsevMichael/Prism/commit/9b1869346b746b6206d1f5f7e1c3d2a9c753aef9))


### Fixed

* **agents:** load the archive unpacker on Node without zlib.crc32 ([#697](https://github.com/RumyantsevMichael/Prism/issues/697)) ([ca41510](https://github.com/RumyantsevMichael/Prism/commit/ca41510578bcd27bffcb107d969975319d0275aa)), closes [#688](https://github.com/RumyantsevMichael/Prism/issues/688)
* **gates:** close an answered question once a session reads its answer ([#683](https://github.com/RumyantsevMichael/Prism/issues/683)) ([e011ae0](https://github.com/RumyantsevMichael/Prism/commit/e011ae078f2dc869e255133e1a24783f77af4d61))
* **launch:** read the result marks again before showing an ended run as finished ([#675](https://github.com/RumyantsevMichael/Prism/issues/675)) ([faf302c](https://github.com/RumyantsevMichael/Prism/commit/faf302c2fa6e6f5286cfa0e0751847c706f9acb6)), closes [#645](https://github.com/RumyantsevMichael/Prism/issues/645)
* **review:** show a document's field lines on separate lines ([#691](https://github.com/RumyantsevMichael/Prism/issues/691)) ([645fb25](https://github.com/RumyantsevMichael/Prism/commit/645fb25c5b27d1e39eb4a737fcd07db5d21579a2))
* **roadmap:** stop showing open work as a record problem ([#690](https://github.com/RumyantsevMichael/Prism/issues/690)) ([588fb09](https://github.com/RumyantsevMichael/Prism/commit/588fb098569185573f6440036026e3aa2b0cc003)), closes [#671](https://github.com/RumyantsevMichael/Prism/issues/671)
* **store:** check a listed folder before listing initiatives and slices ([#687](https://github.com/RumyantsevMichael/Prism/issues/687)) ([16fd86b](https://github.com/RumyantsevMichael/Prism/commit/16fd86bee3c6bf068443968cb3341e342d145a8d)), closes [#685](https://github.com/RumyantsevMichael/Prism/issues/685)

## [0.44.0](https://github.com/RumyantsevMichael/Prism/compare/v0.43.0...v0.44.0) (2026-12-09)


### Added

* discover the test command for each slice ([#670](https://github.com/RumyantsevMichael/Prism/issues/670)) ([e048a71](https://github.com/RumyantsevMichael/Prism/commit/e048a71dbf9580fc57bafe546ecce2ef9adbbb17))


### Documentation

* replace the README banner with the Prism by unhumankind lockup ([#667](https://github.com/RumyantsevMichael/Prism/issues/667)) ([0c7bc08](https://github.com/RumyantsevMichael/Prism/commit/0c7bc08cdb8a4880ec1b645dfac37afdf9f03757))

## [0.43.0](https://github.com/RumyantsevMichael/Prism/compare/v0.42.1...v0.43.0) (2026-12-08)


### Added

* **review:** show document changes and pending questions on the document page ([#658](https://github.com/RumyantsevMichael/Prism/issues/658)) ([2908455](https://github.com/RumyantsevMichael/Prism/commit/2908455e58fc7df732e0826afd642967b702304f))
* **server:** name Prism's processes in process lists ([#654](https://github.com/RumyantsevMichael/Prism/issues/654)) ([0ed1528](https://github.com/RumyantsevMichael/Prism/commit/0ed15285579abf1968d8108066092e22582ffd0b))


### Fixed

* **hooks:** run each event's hooks in one process ([#648](https://github.com/RumyantsevMichael/Prism/issues/648)) ([1e394fc](https://github.com/RumyantsevMichael/Prism/commit/1e394fca25848b9cc6367cb90715efc2e55860c7)), closes [#647](https://github.com/RumyantsevMichael/Prism/issues/647)
* **review:** add the browser test for Folder missing workspaces ([#659](https://github.com/RumyantsevMichael/Prism/issues/659)) ([08fb9a7](https://github.com/RumyantsevMichael/Prism/commit/08fb9a770e6276b0920deb203b02e5351a11a947)), closes [#620](https://github.com/RumyantsevMichael/Prism/issues/620)
* **review:** keep cached views when a computer renews its record ([#625](https://github.com/RumyantsevMichael/Prism/issues/625)) ([69f06e3](https://github.com/RumyantsevMichael/Prism/commit/69f06e3b1041db8c23225be9a6b0dce18ddfdfe2))
* **review:** keep the note button reachable and collapsed notes on one line ([#653](https://github.com/RumyantsevMichael/Prism/issues/653)) ([8e5ad0a](https://github.com/RumyantsevMichael/Prism/commit/8e5ad0a0733cf769f352c8d5a214fa96305e4d1f)), closes [#652](https://github.com/RumyantsevMichael/Prism/issues/652)
* **review:** read an initiative page's work item without its notes ([#656](https://github.com/RumyantsevMichael/Prism/issues/656)) ([4547d73](https://github.com/RumyantsevMichael/Prism/commit/4547d73ccf5953217aacf4f551e8ad60f09a1a22)), closes [#418](https://github.com/RumyantsevMichael/Prism/issues/418)
* **review:** round the slice bar's segments and give it one tooltip ([#651](https://github.com/RumyantsevMichael/Prism/issues/651)) ([8fb03f1](https://github.com/RumyantsevMichael/Prism/commit/8fb03f1d58e01dc2107e2b060c9489dd85209628)), closes [#650](https://github.com/RumyantsevMichael/Prism/issues/650)
* **review:** show a project whose folder is gone as Folder missing, with Remove ([#657](https://github.com/RumyantsevMichael/Prism/issues/657)) ([55f9e13](https://github.com/RumyantsevMichael/Prism/commit/55f9e1304d6c4c01a2fcbd13e71c1192d45db2b3)), closes [#620](https://github.com/RumyantsevMichael/Prism/issues/620)
* **review:** show a renamed workspace's name on the selector without a reload ([#655](https://github.com/RumyantsevMichael/Prism/issues/655)) ([76f4165](https://github.com/RumyantsevMichael/Prism/commit/76f4165830d66f78c379bf1dd113f3bc5835b2f3)), closes [#583](https://github.com/RumyantsevMichael/Prism/issues/583)

## [0.42.1](https://github.com/RumyantsevMichael/Prism/compare/v0.42.0...v0.42.1) (2026-12-07)


### Fixed

* **review:** keep a listing read during a send from showing the change early ([#636](https://github.com/RumyantsevMichael/Prism/issues/636)) ([d38998c](https://github.com/RumyantsevMichael/Prism/commit/d38998cf04d51343f1e31e9c66b3e5835e5e64a5)), closes [#580](https://github.com/RumyantsevMichael/Prism/issues/580)
* **review:** show the asking session and wake older cloud questions ([#634](https://github.com/RumyantsevMichael/Prism/issues/634)) ([c5699f8](https://github.com/RumyantsevMichael/Prism/commit/c5699f83dec710d60e8ee51f3122137b5e9a6e64))
* **server:** move the personal server when a hook finds a newer release ([#641](https://github.com/RumyantsevMichael/Prism/issues/641)) ([9178392](https://github.com/RumyantsevMichael/Prism/commit/9178392b615fc66f71de7423be913f646398568c)), closes [#621](https://github.com/RumyantsevMichael/Prism/issues/621)
* **server:** run a verification's tests with the session's environment ([#638](https://github.com/RumyantsevMichael/Prism/issues/638)) ([339e98f](https://github.com/RumyantsevMichael/Prism/commit/339e98fb4420fae8e7424ea7004cbed3d3bffd71)), closes [#637](https://github.com/RumyantsevMichael/Prism/issues/637)
* **server:** wait for the Windows starter to write a server's exit code ([#630](https://github.com/RumyantsevMichael/Prism/issues/630)) ([f74068c](https://github.com/RumyantsevMichael/Prism/commit/f74068c2fa84c8d5da172fcbd821c918f1018b02)), closes [#580](https://github.com/RumyantsevMichael/Prism/issues/580)

## [0.42.0](https://github.com/RumyantsevMichael/Prism/compare/v0.41.1...v0.42.0) (2026-12-06)


### Added

* **review:** comment on documents inline with notes ([#599](https://github.com/RumyantsevMichael/Prism/issues/599)) ([99c16a2](https://github.com/RumyantsevMichael/Prism/commit/99c16a23cb52df966e055717055ecca06fe5f9e7))
* **review:** manage a workspace and its repositories in a settings window ([#606](https://github.com/RumyantsevMichael/Prism/issues/606)) ([02f8c84](https://github.com/RumyantsevMichael/Prism/commit/02f8c848f8a75be2946f3c8aefc4ceef0b805743)), closes [#583](https://github.com/RumyantsevMichael/Prism/issues/583)


### Fixed

* **review:** accept '=' in the password of an https code remote ([#618](https://github.com/RumyantsevMichael/Prism/issues/618)) ([44009f7](https://github.com/RumyantsevMichael/Prism/commit/44009f742cadd77bf571b85fe112cea5f6b4cecc)), closes [#534](https://github.com/RumyantsevMichael/Prism/issues/534)
* **review:** finish the remaining app UI items ([#624](https://github.com/RumyantsevMichael/Prism/issues/624)) ([2d5427c](https://github.com/RumyantsevMichael/Prism/commit/2d5427cab747f5547f2d2fc73923e859866207a0))
* **server:** list only the prism marketplace when reading Codex's plugin ([#623](https://github.com/RumyantsevMichael/Prism/issues/623)) ([2be955d](https://github.com/RumyantsevMichael/Prism/commit/2be955da6f244b7ce82b0a4f0e2b1ef5b75321eb)), closes [#619](https://github.com/RumyantsevMichael/Prism/issues/619)
* **server:** read the registrations again for one a store sync just wrote ([#628](https://github.com/RumyantsevMichael/Prism/issues/628)) ([005a670](https://github.com/RumyantsevMichael/Prism/commit/005a670ca550caf7a1379e8d36b57e68cbbfe16a)), closes [#583](https://github.com/RumyantsevMichael/Prism/issues/583)
* **store:** take the branch's records at a release's first sync of a clone ([#632](https://github.com/RumyantsevMichael/Prism/issues/632)) ([7ef0373](https://github.com/RumyantsevMichael/Prism/commit/7ef03736d7cc27ba445f99514e9278ff61a31be2)), closes [#631](https://github.com/RumyantsevMichael/Prism/issues/631)

## [0.41.1](https://github.com/RumyantsevMichael/Prism/compare/v0.41.0...v0.41.1) (2026-12-05)


### Fixed

* **review:** give ssh remotes of different users separate code clones ([#615](https://github.com/RumyantsevMichael/Prism/issues/615)) ([821fd39](https://github.com/RumyantsevMichael/Prism/commit/821fd397115f1543bc6bf9edbe5cf1391759b34b)), closes [#535](https://github.com/RumyantsevMichael/Prism/issues/535)
* run Prism's commands by path instead of from bin/ ([#612](https://github.com/RumyantsevMichael/Prism/issues/612)) ([cf66cd7](https://github.com/RumyantsevMichael/Prism/commit/cf66cd721526910ddd2142a3418c26e80498706e)), closes [#601](https://github.com/RumyantsevMichael/Prism/issues/601)
* **server:** answer Git object reads from one process for each repository ([#614](https://github.com/RumyantsevMichael/Prism/issues/614)) ([38b3942](https://github.com/RumyantsevMichael/Prism/commit/38b3942b918b9f1f5202ebf6682ac3f3e8747101))

## [0.41.0](https://github.com/RumyantsevMichael/Prism/compare/v0.40.0...v0.41.0) (2026-12-04)


### Added

* **migration:** answer format migration questions one by one ([#564](https://github.com/RumyantsevMichael/Prism/issues/564)) ([8f214c2](https://github.com/RumyantsevMichael/Prism/commit/8f214c2a69f6e90a2919e55acddff4f141120af7)), closes [#563](https://github.com/RumyantsevMichael/Prism/issues/563)


### Fixed

* **agents:** read Codex turn metadata the same way in every reader ([#609](https://github.com/RumyantsevMichael/Prism/issues/609)) ([55c38f5](https://github.com/RumyantsevMichael/Prism/commit/55c38f5ffc9e1a9ac9168048a48b093a857cc55b)), closes [#524](https://github.com/RumyantsevMichael/Prism/issues/524)
* **review:** keep menu arrow keys right when a focused item turns off ([#610](https://github.com/RumyantsevMichael/Prism/issues/610)) ([30bd6bb](https://github.com/RumyantsevMichael/Prism/commit/30bd6bb535d358342807991b5860e131e1ce565c)), closes [#587](https://github.com/RumyantsevMichael/Prism/issues/587)
* **server:** check a call's repository before its tool runs ([#608](https://github.com/RumyantsevMichael/Prism/issues/608)) ([d3d41ca](https://github.com/RumyantsevMichael/Prism/commit/d3d41caca709c8c59ff2ec29839f9b6b6e2bb353)), closes [#543](https://github.com/RumyantsevMichael/Prism/issues/543)
* wait for a personal server start that is under way before running apart ([#600](https://github.com/RumyantsevMichael/Prism/issues/600)) ([f2609ff](https://github.com/RumyantsevMichael/Prism/commit/f2609ff9ba6b6dc4c83bc7dad4b4eae6dad81185)), closes [#579](https://github.com/RumyantsevMichael/Prism/issues/579) [#262](https://github.com/RumyantsevMichael/Prism/issues/262)

## [0.40.0](https://github.com/RumyantsevMichael/Prism/compare/v0.39.0...v0.40.0) (2026-12-04)


### Added

* **review:** continue a question's work with the press that answers it ([#597](https://github.com/RumyantsevMichael/Prism/issues/597)) ([22488c7](https://github.com/RumyantsevMichael/Prism/commit/22488c79eb241ebc5f1f87a3a46f75b4602a359c)), closes [#572](https://github.com/RumyantsevMichael/Prism/issues/572) [#587](https://github.com/RumyantsevMichael/Prism/issues/587)


### Fixed

* **initiative:** name the requirements a coverage refusal is about ([#570](https://github.com/RumyantsevMichael/Prism/issues/570)) ([314638d](https://github.com/RumyantsevMichael/Prism/commit/314638d2f0b4bff22567811943cb520b6a3ebd07)), closes [#569](https://github.com/RumyantsevMichael/Prism/issues/569)
* **server:** start the Windows server from folders named with %NAME% ([#596](https://github.com/RumyantsevMichael/Prism/issues/596)) ([23a4d85](https://github.com/RumyantsevMichael/Prism/commit/23a4d855c5a3e048f712607af0ec33d22c064b35)), closes [#541](https://github.com/RumyantsevMichael/Prism/issues/541)
* **store:** keep a marker another release writes during a busy rename ([#595](https://github.com/RumyantsevMichael/Prism/issues/595)) ([ac2807e](https://github.com/RumyantsevMichael/Prism/commit/ac2807e935f791bfc42dc12ff611020571efebb8))

## [0.39.0](https://github.com/RumyantsevMichael/Prism/compare/v0.38.0...v0.39.0) (2026-12-04)


### Added

* remove change maps ([#549](https://github.com/RumyantsevMichael/Prism/issues/549)) ([60343fa](https://github.com/RumyantsevMichael/Prism/commit/60343fa12ddfa6ad7308b450d306687f464bff03))
* **review:** build the approved layout changes from the UI review ([#555](https://github.com/RumyantsevMichael/Prism/issues/555)) ([1bb7819](https://github.com/RumyantsevMichael/Prism/commit/1bb781998ca13eca72374b6ecf48828860926f4e))
* **review:** fix UI issues in attention, roadmap, code and slice pages ([#548](https://github.com/RumyantsevMichael/Prism/issues/548)) ([ab20aef](https://github.com/RumyantsevMichael/Prism/commit/ab20aef90432ac3a3e09ee636516b7469c0e8ddd))
* **server:** run every session through one personal server ([#536](https://github.com/RumyantsevMichael/Prism/issues/536)) ([fbd340a](https://github.com/RumyantsevMichael/Prism/commit/fbd340a9fd6d3e234aa4bcd8f7370f6ea528a4c5))


### Fixed

* **release:** load the host smoke test's modules from the installed package ([#592](https://github.com/RumyantsevMichael/Prism/issues/592)) ([f6ec12d](https://github.com/RumyantsevMichael/Prism/commit/f6ec12d9cd528a12c9c82f04c921747eb545e3ff)), closes [#591](https://github.com/RumyantsevMichael/Prism/issues/591)
* **review:** keep Code place pushes and reads moving under load ([#571](https://github.com/RumyantsevMichael/Prism/issues/571)) ([2f38455](https://github.com/RumyantsevMichael/Prism/commit/2f38455a8b89836bedf8f5507111a2b95e799c27))
* **review:** keep warning while a saved store conflict copy waits ([#568](https://github.com/RumyantsevMichael/Prism/issues/568)) ([f9a8822](https://github.com/RumyantsevMichael/Prism/commit/f9a882289d87a4d774acba1403806a44afd9fb73)), closes [#531](https://github.com/RumyantsevMichael/Prism/issues/531)
* **review:** read a launch's result marks again after its record is re-read ([#552](https://github.com/RumyantsevMichael/Prism/issues/552)) ([c961cfc](https://github.com/RumyantsevMichael/Prism/commit/c961cfc766f5a3046fa4e9e13e3586910a900f65))
* **review:** round the first tab with the panel's corner ([#547](https://github.com/RumyantsevMichael/Prism/issues/547)) ([3f7267d](https://github.com/RumyantsevMichael/Prism/commit/3f7267d7cf6b912d7990e8d55edd9e972be00644))
* settle three personal server test races and the sidebar reset race ([#578](https://github.com/RumyantsevMichael/Prism/issues/578)) ([7923b97](https://github.com/RumyantsevMichael/Prism/commit/7923b973f41853764b22217e3a316965ffb74868))
* **store:** never push removals of records another Prism version left unwritten ([#553](https://github.com/RumyantsevMichael/Prism/issues/553)) ([7dbfece](https://github.com/RumyantsevMichael/Prism/commit/7dbfece12e94b50f7922d3f88926eb3b3563a818)), closes [#530](https://github.com/RumyantsevMichael/Prism/issues/530)
* **store:** refuse unknown Git transports for store remotes ([#550](https://github.com/RumyantsevMichael/Prism/issues/550)) ([4dc9776](https://github.com/RumyantsevMichael/Prism/commit/4dc9776ee4147dd391b5d4d3b6fcd6fc40b24f4f))

## [0.38.0](https://github.com/RumyantsevMichael/Prism/compare/v0.37.0...v0.38.0) (2026-12-01)


### Added

* **agents:** record only checked agent facts and show own names ([#525](https://github.com/RumyantsevMichael/Prism/issues/525)) ([e09c87b](https://github.com/RumyantsevMichael/Prism/commit/e09c87b95d9afeee4519430d633f0e30393992a2))
* **review:** fast, consistent Code file view with sticky head and change marks ([#538](https://github.com/RumyantsevMichael/Prism/issues/538)) ([41b7a67](https://github.com/RumyantsevMichael/Prism/commit/41b7a678f9fe6495f0bac3d9413c00d522807cd7))
* **review:** mark gate kinds, confirm answers, fix chrome details ([#521](https://github.com/RumyantsevMichael/Prism/issues/521)) ([47a5ba2](https://github.com/RumyantsevMichael/Prism/commit/47a5ba287d36c8deba7f1f9e980528d56e3ee4da))
* **review:** soften dark theme body text, keep attention text bright ([#533](https://github.com/RumyantsevMichael/Prism/issues/533)) ([fcd794a](https://github.com/RumyantsevMichael/Prism/commit/fcd794afe475e3a2a83e6c3559539d0927da84ea)), closes [#532](https://github.com/RumyantsevMichael/Prism/issues/532)


### Fixed

* **review:** give remotes that differ by port separate code clones ([#516](https://github.com/RumyantsevMichael/Prism/issues/516)) ([fcfd227](https://github.com/RumyantsevMichael/Prism/commit/fcfd22799ef0c7edf2da9d8d8c910b1ba74cc7f8)), closes [#515](https://github.com/RumyantsevMichael/Prism/issues/515)
* **review:** keep Code place refreshes and other requests responsive ([#519](https://github.com/RumyantsevMichael/Prism/issues/519)) ([21d664a](https://github.com/RumyantsevMichael/Prism/commit/21d664a1d63f5900e9352fdac2e4eee257c9b306)), closes [#262](https://github.com/RumyantsevMichael/Prism/issues/262)
* **review:** let a read-only tab open a tab that can make changes ([#529](https://github.com/RumyantsevMichael/Prism/issues/529)) ([6ea31dd](https://github.com/RumyantsevMichael/Prism/commit/6ea31dd8456ee189033f7a354efefc30396d6875))
* **review:** read many branches with a few Git commands, not four each ([#528](https://github.com/RumyantsevMichael/Prism/issues/528)) ([57329af](https://github.com/RumyantsevMichael/Prism/commit/57329afb54927da66f8916655aa4f11d8120b4c1)), closes [#274](https://github.com/RumyantsevMichael/Prism/issues/274) [#262](https://github.com/RumyantsevMichael/Prism/issues/262)

## [0.37.0](https://github.com/RumyantsevMichael/Prism/compare/v0.36.2...v0.37.0) (2026-11-29)


### Added

* **migrations:** apply format migration runs file by file ([#513](https://github.com/RumyantsevMichael/Prism/issues/513)) ([c64acec](https://github.com/RumyantsevMichael/Prism/commit/c64aceca6492a8385a6cb1cd835966f1e31b4d0b)), closes [#512](https://github.com/RumyantsevMichael/Prism/issues/512)


### Fixed

* **review:** resolve store links across scopes for the app and agents ([#511](https://github.com/RumyantsevMichael/Prism/issues/511)) ([d027389](https://github.com/RumyantsevMichael/Prism/commit/d027389da48a63ca68479fcc53bf5cd05828f611)), closes [#398](https://github.com/RumyantsevMichael/Prism/issues/398)

## [0.36.2](https://github.com/RumyantsevMichael/Prism/compare/v0.36.1...v0.36.2) (2026-11-29)


### Fixed

* **initiative:** let approved requirements join planned work ([#504](https://github.com/RumyantsevMichael/Prism/issues/504)) ([0c4f054](https://github.com/RumyantsevMichael/Prism/commit/0c4f054c1d4816943dd68eb60670682d82651782)), closes [#503](https://github.com/RumyantsevMichael/Prism/issues/503)
* **launch:** stop reading ended runs as lost, and name the open newer-format run ([#509](https://github.com/RumyantsevMichael/Prism/issues/509)) ([4d69c9d](https://github.com/RumyantsevMichael/Prism/commit/4d69c9dd37d79cda56a0a4cd69982c00009e725d)), closes [#262](https://github.com/RumyantsevMichael/Prism/issues/262)
* **migrations:** end older-format runs and name refusals on failure ([#500](https://github.com/RumyantsevMichael/Prism/issues/500)) ([768263a](https://github.com/RumyantsevMichael/Prism/commit/768263a6a2028ee714363b243b10f9524b36930b)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)
* **review:** show why a tab is read-only in a banner at the top ([#505](https://github.com/RumyantsevMichael/Prism/issues/505)) ([7a91366](https://github.com/RumyantsevMichael/Prism/commit/7a91366987d0efc2926fbee3b8fc720c60aa6d02))

## [0.36.1](https://github.com/RumyantsevMichael/Prism/compare/v0.36.0...v0.36.1) (2026-11-28)


### Fixed

* measure and move the answer note the page shows when the form redraws ([#497](https://github.com/RumyantsevMichael/Prism/issues/497)) ([696c412](https://github.com/RumyantsevMichael/Prism/commit/696c412a7b450bef3288c9bc0aa5ac8babf3f0b0)), closes [#494](https://github.com/RumyantsevMichael/Prism/issues/494) [#480](https://github.com/RumyantsevMichael/Prism/issues/480)

## [0.36.0](https://github.com/RumyantsevMichael/Prism/compare/v0.35.0...v0.36.0) (2026-11-27)


### Added

* shape emerging work items through question rounds and Draft ADRs ([#490](https://github.com/RumyantsevMichael/Prism/issues/490)) ([1d271d5](https://github.com/RumyantsevMichael/Prism/commit/1d271d5a12d8aaef8d0dc881ae4e1ad62919e4b7))


### Fixed

* **review:** keep a Code tree click made while the view is rebuilt ([#491](https://github.com/RumyantsevMichael/Prism/issues/491)) ([2eb21ab](https://github.com/RumyantsevMichael/Prism/commit/2eb21ababf24916a3ab0c56e7a60757924756bba)), closes [#489](https://github.com/RumyantsevMichael/Prism/issues/489)
* **review:** keep the cursor a person moves while a page is redrawn ([#492](https://github.com/RumyantsevMichael/Prism/issues/492)) ([be426c1](https://github.com/RumyantsevMichael/Prism/commit/be426c1149ec20dd1289e02874b809351c833081)), closes [#480](https://github.com/RumyantsevMichael/Prism/issues/480)

## [0.35.0](https://github.com/RumyantsevMichael/Prism/compare/v0.34.0...v0.35.0) (2026-11-26)


### Added

* **review:** add the Code place with work items, one files tree, and file versions ([#485](https://github.com/RumyantsevMichael/Prism/issues/485)) ([3c97fdb](https://github.com/RumyantsevMichael/Prism/commit/3c97fdb5f0df2c71a3969afce75b684b7a925b77)), closes [#484](https://github.com/RumyantsevMichael/Prism/issues/484)


### Fixed

* give a tool call's session facts hook room for its settings read ([#478](https://github.com/RumyantsevMichael/Prism/issues/478)) ([febd108](https://github.com/RumyantsevMichael/Prism/commit/febd108d15253a990abde757ba99e17c0311cae3)), closes [#462](https://github.com/RumyantsevMichael/Prism/issues/462)
* **launch:** let Codex migration runs finish, and finish runs left unfinished ([#481](https://github.com/RumyantsevMichael/Prism/issues/481)) ([4e415e3](https://github.com/RumyantsevMichael/Prism/commit/4e415e392b9615023d6f84f08325ef0170d550c6)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)
* let the test's other machine push again after a failed ref lock ([#479](https://github.com/RumyantsevMichael/Prism/issues/479)) ([8652f1b](https://github.com/RumyantsevMichael/Prism/commit/8652f1b4a1395368953756e06fcdc61233a224dc)), closes [#475](https://github.com/RumyantsevMichael/Prism/issues/475)
* retry removing an artifact format test's project folder ([#477](https://github.com/RumyantsevMichael/Prism/issues/477)) ([7017488](https://github.com/RumyantsevMichael/Prism/commit/7017488c756ca44a3d0ced6c11087ed9f7bddb4b)), closes [#461](https://github.com/RumyantsevMichael/Prism/issues/461)
* return a verify_slice run that settled after its caller returned ([#482](https://github.com/RumyantsevMichael/Prism/issues/482)) ([4e58024](https://github.com/RumyantsevMichael/Prism/commit/4e580248f3b40dce70432fb298ecf049c006ca88)), closes [#471](https://github.com/RumyantsevMichael/Prism/issues/471)
* **review:** keep a click on the Code tree through a redraw ([#487](https://github.com/RumyantsevMichael/Prism/issues/487)) ([e1de091](https://github.com/RumyantsevMichael/Prism/commit/e1de091cb7c02bce4cf263521668409979a3a52b)), closes [#486](https://github.com/RumyantsevMichael/Prism/issues/486)
* **review:** keep migration runs reachable from Attention and resumable ([#483](https://github.com/RumyantsevMichael/Prism/issues/483)) ([400bcf7](https://github.com/RumyantsevMichael/Prism/commit/400bcf7ba0a45d16c506cc9ae9cf8407bdcc5bbd)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)
* **review:** wait for the review app's Git work before it closes ([#488](https://github.com/RumyantsevMichael/Prism/issues/488)) ([61a737b](https://github.com/RumyantsevMichael/Prism/commit/61a737be08b8c3ca45ed6e6591d5c21ebef9e494)), closes [#486](https://github.com/RumyantsevMichael/Prism/issues/486)
* wait for the run dialog's hosts before reading its host message ([#465](https://github.com/RumyantsevMichael/Prism/issues/465)) ([173e2fa](https://github.com/RumyantsevMichael/Prism/commit/173e2face49e705af713a242ea319e0b737c662d)), closes [#460](https://github.com/RumyantsevMichael/Prism/issues/460)

## [0.34.0](https://github.com/RumyantsevMichael/Prism/compare/v0.33.0...v0.34.0) (2026-11-25)


### Added

* **review:** name a gate's work as a row under its question ([#470](https://github.com/RumyantsevMichael/Prism/issues/470)) ([176a818](https://github.com/RumyantsevMichael/Prism/commit/176a818b5e90c85859ce4ff1dfce8fc3283897a7)), closes [#454](https://github.com/RumyantsevMichael/Prism/issues/454)


### Fixed

* judge an accepted design's test examples against its frozen tests ([#473](https://github.com/RumyantsevMichael/Prism/issues/473)) ([4639841](https://github.com/RumyantsevMichael/Prism/commit/463984157476375794b5c9b58866184b2e197d67)), closes [#472](https://github.com/RumyantsevMichael/Prism/issues/472)
* **launch:** let Codex migration runs start on macOS installs ([#457](https://github.com/RumyantsevMichael/Prism/issues/457)) ([20ce2d7](https://github.com/RumyantsevMichael/Prism/commit/20ce2d7afebfdac4471d93be3ecc96c4767bf2fb)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)
* load a browser test page again when a network change broke it ([#463](https://github.com/RumyantsevMichael/Prism/issues/463)) ([a524408](https://github.com/RumyantsevMichael/Prism/commit/a524408543283eb9ce533294c79d1551f70e246e)), closes [#262](https://github.com/RumyantsevMichael/Prism/issues/262)
* **review:** report a browser that never opened and say why a tab is read-only ([#469](https://github.com/RumyantsevMichael/Prism/issues/469)) ([713aa90](https://github.com/RumyantsevMichael/Prism/commit/713aa906cdc035259965dbdd3f2f9dfca909e2f8))
* stop the review app's idle rebuild loop and repeated reads ([#464](https://github.com/RumyantsevMichael/Prism/issues/464)) ([29db9d7](https://github.com/RumyantsevMichael/Prism/commit/29db9d75cfcfe6abca39620f3ea721264cb328f0)), closes [#418](https://github.com/RumyantsevMichael/Prism/issues/418)
* wait for the Codex deferred hold's renewal instead of a fixed sleep ([#459](https://github.com/RumyantsevMichael/Prism/issues/459)) ([8493de6](https://github.com/RumyantsevMichael/Prism/commit/8493de6bd46d54250fb9630d6999fbfa06608c95)), closes [#458](https://github.com/RumyantsevMichael/Prism/issues/458)

## [0.33.0](https://github.com/RumyantsevMichael/Prism/compare/v0.32.0...v0.33.0) (2026-11-24)


### Added

* **gates:** answer gates after their session has gone ([#437](https://github.com/RumyantsevMichael/Prism/issues/437)) ([4f63499](https://github.com/RumyantsevMichael/Prism/commit/4f6349903db8a49e2989cca97ac04c48d8f5bc2b))
* **review:** lay out gate cards around what happened and their documents ([#455](https://github.com/RumyantsevMichael/Prism/issues/455)) ([efcf740](https://github.com/RumyantsevMichael/Prism/commit/efcf7409f7bd9d4dad64875e44d354399a1d1003)), closes [#453](https://github.com/RumyantsevMichael/Prism/issues/453) [#454](https://github.com/RumyantsevMichael/Prism/issues/454)


### Fixed

* **gates:** hold a Codex deferred wait's gates until its Stop hook ([#441](https://github.com/RumyantsevMichael/Prism/issues/441)) ([b077e27](https://github.com/RumyantsevMichael/Prism/commit/b077e27f35b3daab8b8e6d397b08a3f01beb6d9a)), closes [#148](https://github.com/RumyantsevMichael/Prism/issues/148)
* **launch:** judge a run's result as of the time it ended ([#442](https://github.com/RumyantsevMichael/Prism/issues/442)) ([b373c69](https://github.com/RumyantsevMichael/Prism/commit/b373c690f0d964e877b9ab435a892610c32846f3)), closes [#438](https://github.com/RumyantsevMichael/Prism/issues/438)
* let the test's other machine rebase a push that a store sync beat ([#450](https://github.com/RumyantsevMichael/Prism/issues/450)) ([2a1d231](https://github.com/RumyantsevMichael/Prism/commit/2a1d2315c39a289aaeed3adb03610f6609fd5be0)), closes [#449](https://github.com/RumyantsevMichael/Prism/issues/449)
* **review:** keep the Settings dialog one size across its sections ([#447](https://github.com/RumyantsevMichael/Prism/issues/447)) ([e494c1f](https://github.com/RumyantsevMichael/Prism/commit/e494c1f55ce4c2c9f5dcba9e14f758ccd96325d2)), closes [#446](https://github.com/RumyantsevMichael/Prism/issues/446)
* **review:** notice store files rewritten by a rename at once on Linux ([#448](https://github.com/RumyantsevMichael/Prism/issues/448)) ([a8fe8f1](https://github.com/RumyantsevMichael/Prism/commit/a8fe8f1c0c0e029af6dfebf86e339c7e0bb1d58f)), closes [#443](https://github.com/RumyantsevMichael/Prism/issues/443)
* **review:** show where a multi-line leftover starts on a run's page ([#440](https://github.com/RumyantsevMichael/Prism/issues/440)) ([df366b3](https://github.com/RumyantsevMichael/Prism/commit/df366b35cbc2c854d7deff218f481b0beb5a580b))
* run format migrations on current Codex and say what breaks a file's format ([#445](https://github.com/RumyantsevMichael/Prism/issues/445)) ([7791786](https://github.com/RumyantsevMichael/Prism/commit/779178694f08a2ca74e3bf0eb995e21570549c10)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)
* stop the unsent-notes sync tests' servers before removing their folder ([#452](https://github.com/RumyantsevMichael/Prism/issues/452)) ([4a73c12](https://github.com/RumyantsevMichael/Prism/commit/4a73c12733fde5cd6a6ac7109b5c49674e8b4d1b)), closes [#451](https://github.com/RumyantsevMichael/Prism/issues/451)

## [0.32.0](https://github.com/RumyantsevMichael/Prism/compare/v0.31.1...v0.32.0) (2026-11-23)


### Added

* check artifacts against versioned formats and migrate them ([#421](https://github.com/RumyantsevMichael/Prism/issues/421)) ([a092bad](https://github.com/RumyantsevMichael/Prism/commit/a092badb0ea4b10df923809ed63d8f98bd292969)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)
* **launch:** never leave a launched run waiting on a question that no person sees ([#420](https://github.com/RumyantsevMichael/Prism/issues/420)) ([16953f2](https://github.com/RumyantsevMichael/Prism/commit/16953f2816be044b9d48ed60421cc78e0dde878c))
* **review:** say in the store's details which folders are checked instead of watched ([#434](https://github.com/RumyantsevMichael/Prism/issues/434)) ([17bdd88](https://github.com/RumyantsevMichael/Prism/commit/17bdd8857f58533789ebc4ea907b98e70427a04a)), closes [#418](https://github.com/RumyantsevMichael/Prism/issues/418)


### Fixed

* **launch:** fix ACP agent problems found in a macOS test of every registry agent ([#435](https://github.com/RumyantsevMichael/Prism/issues/435)) ([2bbda84](https://github.com/RumyantsevMichael/Prism/commit/2bbda84a90f63461d722f7eb305c5e2a1740a4b0)), closes [#429](https://github.com/RumyantsevMichael/Prism/issues/429) [#430](https://github.com/RumyantsevMichael/Prism/issues/430) [#431](https://github.com/RumyantsevMichael/Prism/issues/431) [#432](https://github.com/RumyantsevMichael/Prism/issues/432) [#433](https://github.com/RumyantsevMichael/Prism/issues/433)
* **launch:** show a sign-in reason once and find ACP agents' Prism tools on every platform ([#426](https://github.com/RumyantsevMichael/Prism/issues/426)) ([47fd78c](https://github.com/RumyantsevMichael/Prism/commit/47fd78c6f4d598544f3dc05060f9a96fffdd8ace))
* **review:** keep watching a project whose configuration names a missing path ([#427](https://github.com/RumyantsevMichael/Prism/issues/427)) ([972d153](https://github.com/RumyantsevMichael/Prism/commit/972d15326509edac390e8fb72678efbd748c2f39)), closes [#418](https://github.com/RumyantsevMichael/Prism/issues/418)
* **review:** refresh open pages when the records change instead of polling ([#423](https://github.com/RumyantsevMichael/Prism/issues/423)) ([9508246](https://github.com/RumyantsevMichael/Prism/commit/95082464680d80ba183862299c22f050ab18450d)), closes [#418](https://github.com/RumyantsevMichael/Prism/issues/418)
* **review:** render gate answers with the shared action renderer ([#428](https://github.com/RumyantsevMichael/Prism/issues/428)) ([dc97a63](https://github.com/RumyantsevMichael/Prism/commit/dc97a63757b270ff86efb8e21e8c5d5cb9f74fd9)), closes [#152](https://github.com/RumyantsevMichael/Prism/issues/152)
* **server:** keep each Codex agent's deferred gate wait ([#436](https://github.com/RumyantsevMichael/Prism/issues/436)) ([8b765ec](https://github.com/RumyantsevMichael/Prism/commit/8b765ecae357ee2644ff40847c6374c735e909c0)), closes [#145](https://github.com/RumyantsevMichael/Prism/issues/145)

## [0.31.1](https://github.com/RumyantsevMichael/Prism/compare/v0.31.0...v0.31.1) (2026-11-22)


### Fixed

* **review:** reuse built views until the records they read change ([#419](https://github.com/RumyantsevMichael/Prism/issues/419)) ([1e8e086](https://github.com/RumyantsevMichael/Prism/commit/1e8e08660029b4d06f29f2f94a52fa6e3ad1fb3d)), closes [#418](https://github.com/RumyantsevMichael/Prism/issues/418)

## [0.31.0](https://github.com/RumyantsevMichael/Prism/compare/v0.30.0...v0.31.0) (2026-11-21)


### Added

* **personal-settings:** keep each person's own settings on their machine ([#401](https://github.com/RumyantsevMichael/Prism/issues/401)) ([bf6b472](https://github.com/RumyantsevMichael/Prism/commit/bf6b472971182cedaaf4615f8c5d22ed1665ee60))
* **review:** reach any coding agent through the Agent Client Protocol ([#407](https://github.com/RumyantsevMichael/Prism/issues/407)) ([296f568](https://github.com/RumyantsevMichael/Prism/commit/296f568d3b8836e8af85dc2e53922688badb7c16))
* **review:** show the whole linked section in a wider, scrolling preview ([#399](https://github.com/RumyantsevMichael/Prism/issues/399)) ([338e826](https://github.com/RumyantsevMichael/Prism/commit/338e826e586d0c7727acd45b057d1ff03e562758)), closes [#376](https://github.com/RumyantsevMichael/Prism/issues/376) [#380](https://github.com/RumyantsevMichael/Prism/issues/380)


### Fixed

* **review:** tighten an old app folder that others can read ([#409](https://github.com/RumyantsevMichael/Prism/issues/409)) ([2497fbe](https://github.com/RumyantsevMichael/Prism/commit/2497fbee84eaa5801e38c19bc46433f2e5802df8)), closes [#139](https://github.com/RumyantsevMichael/Prism/issues/139)
* **server:** keep record writes during hashing from failing verification ([#408](https://github.com/RumyantsevMichael/Prism/issues/408)) ([0a31d2a](https://github.com/RumyantsevMichael/Prism/commit/0a31d2a27e27cfbf60bebb96df7af0e6a49121a7)), closes [#118](https://github.com/RumyantsevMichael/Prism/issues/118)
* **server:** let gate waits outlast the cloud session tool timeout ([#405](https://github.com/RumyantsevMichael/Prism/issues/405)) ([d351a01](https://github.com/RumyantsevMichael/Prism/commit/d351a0105e17451c54b2d3e69963262949a430ed))
* **storage:** trust operating-system links on the way to private storage ([#410](https://github.com/RumyantsevMichael/Prism/issues/410)) ([c8202e0](https://github.com/RumyantsevMichael/Prism/commit/c8202e09879aec5c4cfaf637daf4343e72139fa5)), closes [#142](https://github.com/RumyantsevMichael/Prism/issues/142)

## [0.30.0](https://github.com/RumyantsevMichael/Prism/compare/v0.29.0...v0.30.0) (2026-11-21)


### Added

* **claims:** record the session behind a claim and link to it ([#393](https://github.com/RumyantsevMichael/Prism/issues/393)) ([a98048c](https://github.com/RumyantsevMichael/Prism/commit/a98048c2f1f05ba4a8502a44a8c29859f3d55434))
* **review:** archive ended sessions and rename the Agents groups ([#390](https://github.com/RumyantsevMichael/Prism/issues/390)) ([eef1169](https://github.com/RumyantsevMichael/Prism/commit/eef1169e958d0f3348c419cf72d3ef13bba6e7aa))
* **review:** link an approval gate to the work item it serves ([#400](https://github.com/RumyantsevMichael/Prism/issues/400)) ([78f2d1b](https://github.com/RumyantsevMichael/Prism/commit/78f2d1b49645c2466ff9cf018f2caa1c473eac37)), closes [#383](https://github.com/RumyantsevMichael/Prism/issues/383)
* **review:** open frozen tests, failing tests, and run logs in the side panel ([#397](https://github.com/RumyantsevMichael/Prism/issues/397)) ([d8d96c4](https://github.com/RumyantsevMichael/Prism/commit/d8d96c427354329187179bd2f707163e1515938c))
* **review:** pan zoomed-in diagrams by dragging them ([#396](https://github.com/RumyantsevMichael/Prism/issues/396)) ([8207fa2](https://github.com/RumyantsevMichael/Prism/commit/8207fa2fa3aa158a30285d4757f9563e08953ab0))
* **review:** say which program and version a model list came from ([#394](https://github.com/RumyantsevMichael/Prism/issues/394)) ([8cd0b21](https://github.com/RumyantsevMichael/Prism/commit/8cd0b213df012d17c422eba350d0639428b1b63e)), closes [#378](https://github.com/RumyantsevMichael/Prism/issues/378) [#387](https://github.com/RumyantsevMichael/Prism/issues/387)


### Fixed

* make review and roadmap tool answers predictable and brief ([#389](https://github.com/RumyantsevMichael/Prism/issues/389)) ([05bdc31](https://github.com/RumyantsevMichael/Prism/commit/05bdc31387f7a57082616c961111794b6dc627b8))
* refuse the host question tool while the session's gate waits ([#392](https://github.com/RumyantsevMichael/Prism/issues/392)) ([63bb8c7](https://github.com/RumyantsevMichael/Prism/commit/63bb8c7c6faa954bd7611897c07d123036e558f4)), closes [#377](https://github.com/RumyantsevMichael/Prism/issues/377)
* **review:** keep open dialogs through the page's automatic refresh ([#395](https://github.com/RumyantsevMichael/Prism/issues/395)) ([163e5d2](https://github.com/RumyantsevMichael/Prism/commit/163e5d267320a685fafffed7603e33a32e681dfe)), closes [#375](https://github.com/RumyantsevMichael/Prism/issues/375)
* **review:** say which branches hold a slice's verified files ([#369](https://github.com/RumyantsevMichael/Prism/issues/369)) ([3bf9f17](https://github.com/RumyantsevMichael/Prism/commit/3bf9f179fbf77e1e8d48626a1769acd0603fc28c))
* **review:** show a design's undeclared diagrams in the Views tab ([#391](https://github.com/RumyantsevMichael/Prism/issues/391)) ([f499166](https://github.com/RumyantsevMichael/Prism/commit/f4991666c8b3c742698f2305a07cb3326d56b810))

## [0.29.0](https://github.com/RumyantsevMichael/Prism/compare/v0.28.0...v0.29.0) (2026-11-20)


### Added

* **review:** configure a launched run before it starts ([#365](https://github.com/RumyantsevMichael/Prism/issues/365)) ([4dc9629](https://github.com/RumyantsevMichael/Prism/commit/4dc96294cd8abdc638958f76f4597813f7c19046)), closes [#356](https://github.com/RumyantsevMichael/Prism/issues/356)
* **review:** show who opened an agent's tab group and stop selecting control text ([#358](https://github.com/RumyantsevMichael/Prism/issues/358)) ([dc30df2](https://github.com/RumyantsevMichael/Prism/commit/dc30df205c33fa0b9cb48f9ae948fb5a079a489a))


### Fixed

* **build:** stop tracking a node_modules link in the native runtime ([#366](https://github.com/RumyantsevMichael/Prism/issues/366)) ([5cddfbe](https://github.com/RumyantsevMichael/Prism/commit/5cddfbe3b38eb8ebb301c176e62e568a20adafa8)), closes [#359](https://github.com/RumyantsevMichael/Prism/issues/359)
* **review:** time the launch window from the dialog's end ([#354](https://github.com/RumyantsevMichael/Prism/issues/354)) ([662f472](https://github.com/RumyantsevMichael/Prism/commit/662f472d4268488eb9c9c44b255df33d4962d141)), closes [#221](https://github.com/RumyantsevMichael/Prism/issues/221)
* **roadmap:** record legacy shipped initiatives without the ship gate ([#353](https://github.com/RumyantsevMichael/Prism/issues/353)) ([362537b](https://github.com/RumyantsevMichael/Prism/commit/362537badc5cc545ed4305484b05f21ec70c3fa6)), closes [#249](https://github.com/RumyantsevMichael/Prism/issues/249)
* **roadmap:** report readyToShip false where ship refuses linked ADRs ([#355](https://github.com/RumyantsevMichael/Prism/issues/355)) ([95be320](https://github.com/RumyantsevMichael/Prism/commit/95be320834d3ea9ea886228ce5427bad2b8a1d42))
* **test:** wait for the Agents page's Resume action before counting it ([#350](https://github.com/RumyantsevMichael/Prism/issues/350)) ([ed97076](https://github.com/RumyantsevMichael/Prism/commit/ed9707616dea692deecc68e3f9171772d9826429))


### Changed

* **review:** type the review app's browser modules ([#364](https://github.com/RumyantsevMichael/Prism/issues/364)) ([9b2ad69](https://github.com/RumyantsevMichael/Prism/commit/9b2ad691e971c9230df1476e9a1e03dab2409bb2)), closes [#359](https://github.com/RumyantsevMichael/Prism/issues/359)
* **server:** type the base and shared workflow modules in TypeScript ([#360](https://github.com/RumyantsevMichael/Prism/issues/360)) ([cadd75f](https://github.com/RumyantsevMichael/Prism/commit/cadd75f144afa2ddaa137f19a64ecbecbf3e4e57)), closes [#359](https://github.com/RumyantsevMichael/Prism/issues/359)
* **server:** type the review server, entry points, and hooks ([#363](https://github.com/RumyantsevMichael/Prism/issues/363)) ([669b570](https://github.com/RumyantsevMichael/Prism/commit/669b570386e7b334a1215dc65c110d6d4935be98)), closes [#359](https://github.com/RumyantsevMichael/Prism/issues/359)
* **server:** type the store, session, and repository-intelligence modules ([#362](https://github.com/RumyantsevMichael/Prism/issues/362)) ([6107e7c](https://github.com/RumyantsevMichael/Prism/commit/6107e7c9ed2f13e5e30b4351e974946593b75723)), closes [#359](https://github.com/RumyantsevMichael/Prism/issues/359)

## [0.28.0](https://github.com/RumyantsevMichael/Prism/compare/v0.27.1...v0.28.0) (2026-11-19)


### Added

* design views that fit the change ([#324](https://github.com/RumyantsevMichael/Prism/issues/324)) ([8649f7a](https://github.com/RumyantsevMichael/Prism/commit/8649f7a89992418358b3726526a45b9c68cca4ac)), closes [#323](https://github.com/RumyantsevMichael/Prism/issues/323)
* **review:** restyle tab groups, drop the Keep button, pin the answer ([#345](https://github.com/RumyantsevMichael/Prism/issues/345)) ([96ab3d0](https://github.com/RumyantsevMichael/Prism/commit/96ab3d015f99cc4e35c59c13484fa3f0926e64d3))
* **review:** show every agent in an Agents menu and page ([#349](https://github.com/RumyantsevMichael/Prism/issues/349)) ([1f9b9e6](https://github.com/RumyantsevMichael/Prism/commit/1f9b9e6c6442b1bed05d9207077a8ea20ffa9adf)), closes [#160](https://github.com/RumyantsevMichael/Prism/issues/160)


### Fixed

* accept an ADR that a ship left Proposed at a person's approval ([15f06b4](https://github.com/RumyantsevMichael/Prism/commit/15f06b407609f68e870a26d5efd1e08132a2e44a))
* find squash ship commits and keep ADRs from staying Proposed after a ship ([#348](https://github.com/RumyantsevMichael/Prism/issues/348)) ([15f06b4](https://github.com/RumyantsevMichael/Prism/commit/15f06b407609f68e870a26d5efd1e08132a2e44a))
* keep showing code fetched last when a code fetch fails ([#341](https://github.com/RumyantsevMichael/Prism/issues/341)) ([f9a6c17](https://github.com/RumyantsevMichael/Prism/commit/f9a6c17531c306b11055b171e786b785c43e2fbf)), closes [#340](https://github.com/RumyantsevMichael/Prism/issues/340)
* keep the SSH command the person set in core.sshCommand ([#335](https://github.com/RumyantsevMichael/Prism/issues/335)) ([1f8fd1b](https://github.com/RumyantsevMichael/Prism/commit/1f8fd1baf7a704014fd85b197aca09db093fc313))
* name an undone record removal in the next tool result ([#334](https://github.com/RumyantsevMichael/Prism/issues/334)) ([144eea3](https://github.com/RumyantsevMichael/Prism/commit/144eea3b2109d9af6b437b779afa9333090bd77a)), closes [#248](https://github.com/RumyantsevMichael/Prism/issues/248)
* record a squash commit as the ship commit of an earlier slice ([15f06b4](https://github.com/RumyantsevMichael/Prism/commit/15f06b407609f68e870a26d5efd1e08132a2e44a))
* refuse a ship that would leave a cited ADR Proposed unseen ([15f06b4](https://github.com/RumyantsevMichael/Prism/commit/15f06b407609f68e870a26d5efd1e08132a2e44a))
* report a .prism record move made on a review browser request ([#336](https://github.com/RumyantsevMichael/Prism/issues/336)) ([c989355](https://github.com/RumyantsevMichael/Prism/commit/c989355ed2697720745f1cb5948f3c0e522a5ac2)), closes [#321](https://github.com/RumyantsevMichael/Prism/issues/321)
* retry the artifact lock on Windows, and wait for the checked state in flaky tests ([#333](https://github.com/RumyantsevMichael/Prism/issues/333)) ([0c1022a](https://github.com/RumyantsevMichael/Prism/commit/0c1022a4476497e0314f73bf5311a16266a6552f)), closes [#262](https://github.com/RumyantsevMichael/Prism/issues/262)
* **review:** open the review browser in Codex and retire tabs from before a restart ([#343](https://github.com/RumyantsevMichael/Prism/issues/343)) ([62727b7](https://github.com/RumyantsevMichael/Prism/commit/62727b7e138b55094129bdc46fd83cf1a9f8451c))
* **review:** show the latest launched run on its initiative page ([#338](https://github.com/RumyantsevMichael/Prism/issues/338)) ([da49176](https://github.com/RumyantsevMichael/Prism/commit/da491767a9ef56da1739a30a8ffcf14b5a89670a)), closes [#337](https://github.com/RumyantsevMichael/Prism/issues/337)

## [0.27.1](https://github.com/RumyantsevMichael/Prism/compare/v0.27.0...v0.27.1) (2026-11-17)


### Fixed

* attention notifications, sidebar width, scrollbars, resize handles, switcher label ([#311](https://github.com/RumyantsevMichael/Prism/issues/311)) ([6cc0f1e](https://github.com/RumyantsevMichael/Prism/commit/6cc0f1ea2d0adc69f17de97980b1a57b8d8dd94d)), closes [#302](https://github.com/RumyantsevMichael/Prism/issues/302) [#303](https://github.com/RumyantsevMichael/Prism/issues/303) [#304](https://github.com/RumyantsevMichael/Prism/issues/304) [#305](https://github.com/RumyantsevMichael/Prism/issues/305) [#306](https://github.com/RumyantsevMichael/Prism/issues/306) [#307](https://github.com/RumyantsevMichael/Prism/issues/307)
* **hooks:** keep gate answers whole when a gate question is long ([#319](https://github.com/RumyantsevMichael/Prism/issues/319)) ([ac47410](https://github.com/RumyantsevMichael/Prism/commit/ac47410ee42fc55598161c81edd8e39d1884c047)), closes [#241](https://github.com/RumyantsevMichael/Prism/issues/241)
* keep SSH in batch mode with a user-set SSH command ([#317](https://github.com/RumyantsevMichael/Prism/issues/317)) ([25f00ee](https://github.com/RumyantsevMichael/Prism/commit/25f00eec83b491287318378b990ed023661a0c5e)), closes [#273](https://github.com/RumyantsevMichael/Prism/issues/273)
* move artifacts with long store paths into the store ([#310](https://github.com/RumyantsevMichael/Prism/issues/310)) ([c2e1255](https://github.com/RumyantsevMichael/Prism/commit/c2e1255cc8f7e14f14573d392cfdc1f9f87125f0)), closes [#309](https://github.com/RumyantsevMichael/Prism/issues/309)
* redact query strings and fragments of URLs in Git errors ([#301](https://github.com/RumyantsevMichael/Prism/issues/301)) ([a954165](https://github.com/RumyantsevMichael/Prism/commit/a954165989e21ac694b69b1556770e296f7d8bec))
* refuse review files that resolve into .git through a symlink ([#299](https://github.com/RumyantsevMichael/Prism/issues/299)) ([c020081](https://github.com/RumyantsevMichael/Prism/commit/c02008181068a9173b58072da6d8cd5cc35d3776)), closes [#272](https://github.com/RumyantsevMichael/Prism/issues/272)
* report a record move made on a review browser request ([#320](https://github.com/RumyantsevMichael/Prism/issues/320)) ([8411793](https://github.com/RumyantsevMichael/Prism/commit/841179303b94c90ebf88bde41b3d91cd7809b5c1)), closes [#242](https://github.com/RumyantsevMichael/Prism/issues/242)
* **review:** check origin and write session before decoding a code route ([#300](https://github.com/RumyantsevMichael/Prism/issues/300)) ([e5a0761](https://github.com/RumyantsevMichael/Prism/commit/e5a076132ba6d6d7d367e0ee0c4aefd27e386b63)), closes [#276](https://github.com/RumyantsevMichael/Prism/issues/276)
* **review:** keep host names whole in the Launch menu ([#313](https://github.com/RumyantsevMichael/Prism/issues/313)) ([61706a6](https://github.com/RumyantsevMichael/Prism/commit/61706a6819d6d8421d935240ce304f5183314cb0)), closes [#312](https://github.com/RumyantsevMichael/Prism/issues/312)
* stop store sync from pushing removals the disk never received ([#316](https://github.com/RumyantsevMichael/Prism/issues/316)) ([6724063](https://github.com/RumyantsevMichael/Prism/commit/6724063c213f52ce6b90550af12ba12156999d71)), closes [#314](https://github.com/RumyantsevMichael/Prism/issues/314) [#315](https://github.com/RumyantsevMichael/Prism/issues/315) [#88](https://github.com/RumyantsevMichael/Prism/issues/88)

## [0.27.0](https://github.com/RumyantsevMichael/Prism/compare/v0.26.0...v0.27.0) (2026-11-17)


### Added

* filter Knowledge by scope and group libraries by scope ([#297](https://github.com/RumyantsevMichael/Prism/issues/297)) ([2c08fa9](https://github.com/RumyantsevMichael/Prism/commit/2c08fa9ab02cbdb9e7e1a33b5b5024651c139416))

## [0.26.0](https://github.com/RumyantsevMichael/Prism/compare/v0.25.0...v0.26.0) (2026-11-16)


### Added

* **review:** browse every branch's code in one tree on the Code page ([#296](https://github.com/RumyantsevMichael/Prism/issues/296)) ([b39b82e](https://github.com/RumyantsevMichael/Prism/commit/b39b82ec625da6cc635be130aeaabf62592b17ed))
* **review:** draw every status with one palette ([#287](https://github.com/RumyantsevMichael/Prism/issues/287)) ([151b83a](https://github.com/RumyantsevMichael/Prism/commit/151b83ac9d77b2f4c6d85e91a4451253f0328137))
* **review:** head the initiative page with its lane, controls, and slice bar ([#291](https://github.com/RumyantsevMichael/Prism/issues/291)) ([5a2fa87](https://github.com/RumyantsevMichael/Prism/commit/5a2fa874b49864af5a2f6e35106f1fb1d7051965))
* **review:** list requirements, decisions, and diagrams in one table each ([#295](https://github.com/RumyantsevMichael/Prism/issues/295)) ([e36cbab](https://github.com/RumyantsevMichael/Prism/commit/e36cbabd05cb72f2d6b2f5b40094e7ff88e81664))
* **review:** make the review ledger the slice's Review tab ([#292](https://github.com/RumyantsevMichael/Prism/issues/292)) ([996894d](https://github.com/RumyantsevMichael/Prism/commit/996894d9c13518379ab2c7993572c5d9d7c40363))
* **review:** put the roadmap's views in one toolbar and trace dependencies on the board ([#290](https://github.com/RumyantsevMichael/Prism/issues/290)) ([1588c53](https://github.com/RumyantsevMichael/Prism/commit/1588c53b03df1968967b6f9c7e25970414e4a4d2))
* **review:** rework the shell with Settings, a sidebar head toggle, and a resizable sidebar ([#289](https://github.com/RumyantsevMichael/Prism/issues/289)) ([a16a6fa](https://github.com/RumyantsevMichael/Prism/commit/a16a6fac55663d6ad222677f5df7f4063ee1f762))
* **review:** show a Markdown file's changes on its rendered text ([#293](https://github.com/RumyantsevMichael/Prism/issues/293)) ([7010556](https://github.com/RumyantsevMichael/Prism/commit/7010556a32714ec137abeea76a44d91cd75e2f34))

## [0.25.0](https://github.com/RumyantsevMichael/Prism/compare/v0.24.0...v0.25.0) (2026-11-14)


### Added

* open a whole workspace in the review app ([#265](https://github.com/RumyantsevMichael/Prism/issues/265)) ([0632fe1](https://github.com/RumyantsevMichael/Prism/commit/0632fe1ecdaca30e1d91fa64623de2bba5b99f5e))


### Fixed

* **review:** keep times current, let a chosen answer be cleared, add About ([#283](https://github.com/RumyantsevMichael/Prism/issues/283)) ([b047572](https://github.com/RumyantsevMichael/Prism/commit/b0475724cea27b29e8cb39ef83c40fba001a2b35)), closes [#279](https://github.com/RumyantsevMichael/Prism/issues/279) [#280](https://github.com/RumyantsevMichael/Prism/issues/280) [#281](https://github.com/RumyantsevMichael/Prism/issues/281)
* **store:** read a sync's blobs in batches, and steady three Windows test waits ([#270](https://github.com/RumyantsevMichael/Prism/issues/270)) ([40eec8b](https://github.com/RumyantsevMichael/Prism/commit/40eec8b198b942cef4fd90a9d39ee77aa6dd1dcf)), closes [#269](https://github.com/RumyantsevMichael/Prism/issues/269) [#262](https://github.com/RumyantsevMichael/Prism/issues/262)
* **store:** report, log, and accept moved artifacts as a person reads them ([#282](https://github.com/RumyantsevMichael/Prism/issues/282)) ([b39b91f](https://github.com/RumyantsevMichael/Prism/commit/b39b91f6d2edad3a27b780ede3dd3db3aaf12ecf))

## [0.24.0](https://github.com/RumyantsevMichael/Prism/compare/v0.23.0...v0.24.0) (2026-11-13)


### ⚠ BREAKING CHANGES

* With a store, `ship` without an approved correctness gate is refused with `ship_unconfirmed`. The orchestrate skill asks for the gate and passes it as `afterGate`.

### Added

* **index-preparation:** build native indexes that finish, resume and rebuild incrementally ([#264](https://github.com/RumyantsevMichael/Prism/issues/264)) ([0ca0b6d](https://github.com/RumyantsevMichael/Prism/commit/0ca0b6d4fd2f6b6717664d2a71b6e27934d3ed05)), closes [#119](https://github.com/RumyantsevMichael/Prism/issues/119) [#120](https://github.com/RumyantsevMichael/Prism/issues/120) [#14](https://github.com/RumyantsevMichael/Prism/issues/14)
* keep requirements, ADRs and plans in the shared record store ([#201](https://github.com/RumyantsevMichael/Prism/issues/201)) ([b708594](https://github.com/RumyantsevMichael/Prism/commit/b708594eadb89731807e2a1658a3727233e7176b)), closes [#48](https://github.com/RumyantsevMichael/Prism/issues/48)
* **review:** launch, stop and resume headless sessions from the review app ([#212](https://github.com/RumyantsevMichael/Prism/issues/212)) ([903936f](https://github.com/RumyantsevMichael/Prism/commit/903936f92646833159bdef4a72509ee72a6c18fd))


### Fixed

* **ci:** report main failures from colored logs and steady component index tests ([#257](https://github.com/RumyantsevMichael/Prism/issues/257)) ([ccaabc4](https://github.com/RumyantsevMichael/Prism/commit/ccaabc4a552b88e654065041f8f6ac276b134cf5)), closes [#210](https://github.com/RumyantsevMichael/Prism/issues/210) [#237](https://github.com/RumyantsevMichael/Prism/issues/237) [#262](https://github.com/RumyantsevMichael/Prism/issues/262)
* deliver gate answers only to the session that asked ([#215](https://github.com/RumyantsevMichael/Prism/issues/215)) ([6b8df86](https://github.com/RumyantsevMichael/Prism/commit/6b8df86ae09fbf31a34776521ce7a7d2b184175b)), closes [#213](https://github.com/RumyantsevMichael/Prism/issues/213)
* name the record store in record tool results ([#267](https://github.com/RumyantsevMichael/Prism/issues/267)) ([27e1bea](https://github.com/RumyantsevMichael/Prism/commit/27e1bea8420b23258cb018c6c8074f5a37e8f98e)), closes [#261](https://github.com/RumyantsevMichael/Prism/issues/261)
* push store writes when a session ends and show notes to Claude Code ([#263](https://github.com/RumyantsevMichael/Prism/issues/263)) ([2f956a1](https://github.com/RumyantsevMichael/Prism/commit/2f956a19168aedbb0ac7c13aeb3e81992ff756f2)), closes [#48](https://github.com/RumyantsevMichael/Prism/issues/48)
* **review:** fix ten small review app and hook defects ([#239](https://github.com/RumyantsevMichael/Prism/issues/239)) ([1089fee](https://github.com/RumyantsevMichael/Prism/commit/1089fee54068e42db9a3190e479f82efbcadd0ae)), closes [#225](https://github.com/RumyantsevMichael/Prism/issues/225) [#226](https://github.com/RumyantsevMichael/Prism/issues/226) [#227](https://github.com/RumyantsevMichael/Prism/issues/227) [#228](https://github.com/RumyantsevMichael/Prism/issues/228) [#229](https://github.com/RumyantsevMichael/Prism/issues/229) [#230](https://github.com/RumyantsevMichael/Prism/issues/230) [#231](https://github.com/RumyantsevMichael/Prism/issues/231) [#232](https://github.com/RumyantsevMichael/Prism/issues/232) [#233](https://github.com/RumyantsevMichael/Prism/issues/233) [#234](https://github.com/RumyantsevMichael/Prism/issues/234)
* **review:** hide the git windows of the Changed this week count on Windows ([#214](https://github.com/RumyantsevMichael/Prism/issues/214)) ([50776f2](https://github.com/RumyantsevMichael/Prism/commit/50776f2c3c6c0d5bf1d175a535b0209b264d2a55)), closes [#85](https://github.com/RumyantsevMichael/Prism/issues/85)
* **review:** resolve the record store once per page request ([#238](https://github.com/RumyantsevMichael/Prism/issues/238)) ([94b0473](https://github.com/RumyantsevMichael/Prism/commit/94b04731dab2670e7758e765a26548fa03bbd48d)), closes [#85](https://github.com/RumyantsevMichael/Prism/issues/85)
* **review:** stop advertising a design-audit mode to Codex ([#235](https://github.com/RumyantsevMichael/Prism/issues/235)) ([57ebd9b](https://github.com/RumyantsevMichael/Prism/commit/57ebd9b635a1105493238667f83d455ea0a478b4)), closes [#224](https://github.com/RumyantsevMichael/Prism/issues/224)
* stop four recurring CI failures (busy folder, move bound, ellipsis, comment focus) ([#266](https://github.com/RumyantsevMichael/Prism/issues/266)) ([ace9430](https://github.com/RumyantsevMichael/Prism/commit/ace94304aa4afcb753aa73991d93783aff04271a)), closes [#237](https://github.com/RumyantsevMichael/Prism/issues/237) [#210](https://github.com/RumyantsevMichael/Prism/issues/210) [#262](https://github.com/RumyantsevMichael/Prism/issues/262)
* stop Windows CI's two recurring failures and report main failures ([#236](https://github.com/RumyantsevMichael/Prism/issues/236)) ([8b0f364](https://github.com/RumyantsevMichael/Prism/commit/8b0f3645a4094569d71738d692dc34f59007ae10)), closes [#210](https://github.com/RumyantsevMichael/Prism/issues/210) [#85](https://github.com/RumyantsevMichael/Prism/issues/85)


### Documentation

* add requirements for reference repositories and work item pins ([#187](https://github.com/RumyantsevMichael/Prism/issues/187)) ([cf3cfd6](https://github.com/RumyantsevMichael/Prism/commit/cf3cfd63a3ad341269d6a7a5adeddb4541a36fa5))

## [0.23.0](https://github.com/RumyantsevMichael/Prism/compare/v0.22.1...v0.23.0) (2026-11-12)


### Added

* **review:** accept low findings with follow-ups and ask the review loop decision from the findings ([#189](https://github.com/RumyantsevMichael/Prism/issues/189)) ([1ddd03d](https://github.com/RumyantsevMichael/Prism/commit/1ddd03d9ced45a1989208d1915cc913eb8f176f2))


### Fixed

* let only one review app reclaim an abandoned lock, and name failed page loads on Windows ([#191](https://github.com/RumyantsevMichael/Prism/issues/191)) ([77cf710](https://github.com/RumyantsevMichael/Prism/commit/77cf71053fb271497245d8daec7ff114291d62ff)), closes [#85](https://github.com/RumyantsevMichael/Prism/issues/85)
* **review:** keep sessions on a slow shared review app ([#203](https://github.com/RumyantsevMichael/Prism/issues/203)) ([1f044a8](https://github.com/RumyantsevMichael/Prism/commit/1f044a84135960db08b605366e4e14739e4b3f8a)), closes [#195](https://github.com/RumyantsevMichael/Prism/issues/195)
* stop hooks from syncing the record store on every prompt ([#197](https://github.com/RumyantsevMichael/Prism/issues/197)) ([e07da63](https://github.com/RumyantsevMichael/Prism/commit/e07da639ca2cd3572e37dd1d3a470610694b0967)), closes [#196](https://github.com/RumyantsevMichael/Prism/issues/196)

## [0.22.1](https://github.com/RumyantsevMichael/Prism/compare/v0.22.0...v0.22.1) (2026-11-11)


### Fixed

* make Prism work on Windows ([#166](https://github.com/RumyantsevMichael/Prism/issues/166)) ([41decde](https://github.com/RumyantsevMichael/Prism/commit/41decdef06f157b29891a1f743d4d896ab5f008d)), closes [#85](https://github.com/RumyantsevMichael/Prism/issues/85)


### Documentation

* add requirements for index preparation, record search, and reference search ([#186](https://github.com/RumyantsevMichael/Prism/issues/186)) ([aa58d44](https://github.com/RumyantsevMichael/Prism/commit/aa58d4422dcd28ae17c18829cb77b2acccb0a1a9)), closes [#14](https://github.com/RumyantsevMichael/Prism/issues/14) [#119](https://github.com/RumyantsevMichael/Prism/issues/119) [#120](https://github.com/RumyantsevMichael/Prism/issues/120)

## [0.22.0](https://github.com/RumyantsevMichael/Prism/compare/v0.21.0...v0.22.0) (2026-11-11)


### Added

* refuse work on a slice without its holder's claim ([#173](https://github.com/RumyantsevMichael/Prism/issues/173)) ([c631ea1](https://github.com/RumyantsevMichael/Prism/commit/c631ea14fd10caef86e6b0b6103cad98cee82cb4))
* relicense Prism under the Apache License 2.0 ([#182](https://github.com/RumyantsevMichael/Prism/issues/182)) ([95ac431](https://github.com/RumyantsevMichael/Prism/commit/95ac4310b55f08fb954e8980d0e42d97d8722d68))
* **review:** group, rearrange and navigate tabs; keep preferences ([#171](https://github.com/RumyantsevMichael/Prism/issues/171)) ([593fc27](https://github.com/RumyantsevMichael/Prism/commit/593fc27c5419143ba3f98dc4d3adb40b57fca04a))
* **review:** navigate the review app by places ([#177](https://github.com/RumyantsevMichael/Prism/issues/177)) ([10e2ef1](https://github.com/RumyantsevMichael/Prism/commit/10e2ef1d5b6bfb414cda92d63886d8f9b1925374))


### Fixed

* keep session-end hook timeouts within Codex's 3-second limit ([#172](https://github.com/RumyantsevMichael/Prism/issues/172)) ([7b67a01](https://github.com/RumyantsevMichael/Prism/commit/7b67a01f2416f17447b0147a7bef07c54dc8418b))
* **review:** fit the contents panel and join markdown paragraphs ([#167](https://github.com/RumyantsevMichael/Prism/issues/167)) ([fb516bc](https://github.com/RumyantsevMichael/Prism/commit/fb516bc2ebd6aeccbafd9c68dcb49d0bce3056f5))
* **review:** line up single-slice initiatives with multi-slice ones in the sidebar ([#180](https://github.com/RumyantsevMichael/Prism/issues/180)) ([96195fd](https://github.com/RumyantsevMichael/Prism/commit/96195fd733211a1058c36705148ba34e04b0db12))
* **review:** never show Attention before the current place is known ([#183](https://github.com/RumyantsevMichael/Prism/issues/183)) ([49d58be](https://github.com/RumyantsevMichael/Prism/commit/49d58bec80bc8dfc740fc0e4461151097818cff6))
* **review:** stop a tab drop from swallowing the next click ([#179](https://github.com/RumyantsevMichael/Prism/issues/179)) ([ddf4e94](https://github.com/RumyantsevMichael/Prism/commit/ddf4e94d8eb08fead31f396b170b84d39c3732cb))
* settle a component's progress record before its job reports the end ([#175](https://github.com/RumyantsevMichael/Prism/issues/175)) ([2ea1f95](https://github.com/RumyantsevMichael/Prism/commit/2ea1f95e9d71b261d65525d7d6a99e3854c62e95)), closes [#132](https://github.com/RumyantsevMichael/Prism/issues/132)
* stop shipping sharp's LGPL library and check dependency licenses ([#184](https://github.com/RumyantsevMichael/Prism/issues/184)) ([be1c842](https://github.com/RumyantsevMichael/Prism/commit/be1c84284bbd6a9f502e3f59d8fbdf349c05b8d1))


### Documentation

* add approved requirements for artifact formats and migration ([#185](https://github.com/RumyantsevMichael/Prism/issues/185)) ([29a5d79](https://github.com/RumyantsevMichael/Prism/commit/29a5d79db458ea943d8b7d150b4a9701f1ef893a)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)
* ship navigating the review app by places on the roadmap ([#181](https://github.com/RumyantsevMichael/Prism/issues/181)) ([990c97a](https://github.com/RumyantsevMichael/Prism/commit/990c97a0bab9d9694d782604230ceec7dcea3b93)), closes [#178](https://github.com/RumyantsevMichael/Prism/issues/178)

## [0.21.0](https://github.com/RumyantsevMichael/Prism/compare/v0.20.0...v0.21.0) (2026-11-10)


### Added

* give the plugin an icon in Claude Code and Codex ([#158](https://github.com/RumyantsevMichael/Prism/issues/158)) ([dc649e7](https://github.com/RumyantsevMichael/Prism/commit/dc649e7a1f226ea748b98fa5b894e5a6bd9edb65))
* keep shipped work as history and fix done work inside its initiative ([#163](https://github.com/RumyantsevMichael/Prism/issues/163)) ([9328e29](https://github.com/RumyantsevMichael/Prism/commit/9328e29835b1ba190a05c9b286fdf4e7eb0b2594)), closes [#156](https://github.com/RumyantsevMichael/Prism/issues/156)


### Fixed

* keep servers responsive while indexes build, and log what they do ([#168](https://github.com/RumyantsevMichael/Prism/issues/168)) ([4a0fda7](https://github.com/RumyantsevMichael/Prism/commit/4a0fda776225a8373f041c68fbbe49b32d9bfe68))
* **review:** match the approved mockup, restore tabs, and stop the multi-tab freeze ([#157](https://github.com/RumyantsevMichael/Prism/issues/157)) ([049aa9c](https://github.com/RumyantsevMichael/Prism/commit/049aa9ce09d404d0b8d43313a4e05bceb94d4fc4))
* **review:** open stale links in the app, keep previews reachable ([#161](https://github.com/RumyantsevMichael/Prism/issues/161)) ([a28f334](https://github.com/RumyantsevMichael/Prism/commit/a28f334558d37addd02826a29569c8aaa7934887)), closes [#160](https://github.com/RumyantsevMichael/Prism/issues/160)


### Documentation

* ship shipped work history on the roadmap ([#164](https://github.com/RumyantsevMichael/Prism/issues/164)) ([0abcf42](https://github.com/RumyantsevMichael/Prism/commit/0abcf42de1e0fadd31e4d58a5004c3f7521d757d)), closes [#156](https://github.com/RumyantsevMichael/Prism/issues/156)

## [0.20.0](https://github.com/RumyantsevMichael/Prism/compare/v0.19.0...v0.20.0) (2026-11-09)


### Added

* change initiative settings from the review app through generic actions ([#149](https://github.com/RumyantsevMichael/Prism/issues/149)) ([346b324](https://github.com/RumyantsevMichael/Prism/commit/346b32451412b3bee1417838050f33657c5d9370))
* keep an initiative's plan folders and records after it ships ([#133](https://github.com/RumyantsevMichael/Prism/issues/133)) ([f189f6b](https://github.com/RumyantsevMichael/Prism/commit/f189f6b4c61054a59c450c7869c78cfcbe2e1d5a))
* **review:** build the review app on its own UI kit ([#141](https://github.com/RumyantsevMichael/Prism/issues/141)) ([fdcf0c4](https://github.com/RumyantsevMichael/Prism/commit/fdcf0c419718f7cf14c8ee934186431f0cdef414)), closes [#146](https://github.com/RumyantsevMichael/Prism/issues/146)


### Fixed

* harden store sync against untrusted remotes ([#143](https://github.com/RumyantsevMichael/Prism/issues/143)) ([d5ada97](https://github.com/RumyantsevMichael/Prism/commit/d5ada971ab7bd10f349c4e65fc23d8ed7cce33d2))
* keep MCP messages whole on Node 24.19 ([#154](https://github.com/RumyantsevMichael/Prism/issues/154)) ([3ff4547](https://github.com/RumyantsevMichael/Prism/commit/3ff4547263f18c0d929836c2728b34501f951172)), closes [#153](https://github.com/RumyantsevMichael/Prism/issues/153)
* speed up per-component indexes and stop builds waiting behind docs ([#140](https://github.com/RumyantsevMichael/Prism/issues/140)) ([de602a2](https://github.com/RumyantsevMichael/Prism/commit/de602a27cfd49abe75381db1b063a123930a8128)), closes [#14](https://github.com/RumyantsevMichael/Prism/issues/14)


### Documentation

* add approved requirements for workspace artifacts in the store ([#138](https://github.com/RumyantsevMichael/Prism/issues/138)) ([15e583d](https://github.com/RumyantsevMichael/Prism/commit/15e583dc5405c67bb19d36efd53a8cc57996cd09))
* mark initiative settings from the review app shipped on the roadmap ([#150](https://github.com/RumyantsevMichael/Prism/issues/150)) ([9ff56b9](https://github.com/RumyantsevMichael/Prism/commit/9ff56b91ffaf2a2377fa2d49da42188f2ac42915)), closes [#149](https://github.com/RumyantsevMichael/Prism/issues/149)
* mark the components initiative shipped on the roadmap ([#136](https://github.com/RumyantsevMichael/Prism/issues/136)) ([1bb22f9](https://github.com/RumyantsevMichael/Prism/commit/1bb22f9ed70e09d4b1fe1fa93c0a9b184841331e)), closes [#48](https://github.com/RumyantsevMichael/Prism/issues/48)

## [0.19.0](https://github.com/RumyantsevMichael/Prism/compare/v0.18.0...v0.19.0) (2026-11-06)


### ⚠ BREAKING CHANGES

* the workflow-init skill is now setup.
* update_coordination_state no longer accepts settings.agentFlow; a stored value is dropped when coordination state is read.

### Added

* draw diagrams in previews, name workspaces, and open a whole workspace ([#121](https://github.com/RumyantsevMichael/Prism/issues/121)) ([7075e85](https://github.com/RumyantsevMichael/Prism/commit/7075e8542094497502e08c16709cef380f563826))
* keep the orchestrator out of child skills and remove mono flow ([#125](https://github.com/RumyantsevMichael/Prism/issues/125)) ([4729690](https://github.com/RumyantsevMichael/Prism/commit/472969053a97f30fab94336ddc2972877fbd6315))
* make every decision and action question explain itself ([#127](https://github.com/RumyantsevMichael/Prism/issues/127)) ([1d79c84](https://github.com/RumyantsevMichael/Prism/commit/1d79c84cbb77fdfab367041917b31c06e9ca0a9b))
* offer Prism when a new conversation starts with work that changes documented intent ([#130](https://github.com/RumyantsevMichael/Prism/issues/130)) ([7242959](https://github.com/RumyantsevMichael/Prism/commit/7242959f1833c2db50ce04ae9d953ed5b277442f))
* prepare one native index per component ([#131](https://github.com/RumyantsevMichael/Prism/issues/131)) ([8637963](https://github.com/RumyantsevMichael/Prism/commit/8637963b7e9ac457f1a7c6da399350c4cd4ee777)), closes [#48](https://github.com/RumyantsevMichael/Prism/issues/48)
* replace workflow-init with a setup skill that onboards, amends, and migrates ([#128](https://github.com/RumyantsevMichael/Prism/issues/128)) ([b7fe598](https://github.com/RumyantsevMichael/Prism/commit/b7fe59834d1f4035ac9b24bf2ac5e84f6199b83b)), closes [#59](https://github.com/RumyantsevMichael/Prism/issues/59)


### Fixed

* attribute Codex subagent cost and smoke-test a real Codex turn in CI ([#129](https://github.com/RumyantsevMichael/Prism/issues/129)) ([f41e02b](https://github.com/RumyantsevMichael/Prism/commit/f41e02b0bf25ecb0fdccab97d72a03e176d7e4bc)), closes [#85](https://github.com/RumyantsevMichael/Prism/issues/85)
* Codex run totals and context capacity on Codex 0.166 ([#124](https://github.com/RumyantsevMichael/Prism/issues/124)) ([042a276](https://github.com/RumyantsevMichael/Prism/commit/042a276f0717989e71ee2f18a392d747fe42db1f))
* keep Codex slice claims across server restarts ([#123](https://github.com/RumyantsevMichael/Prism/issues/123)) ([f9f697e](https://github.com/RumyantsevMichael/Prism/commit/f9f697effc5130e373c348a1efd5976aaacbae65)), closes [#122](https://github.com/RumyantsevMichael/Prism/issues/122)

## [0.18.0](https://github.com/RumyantsevMichael/Prism/compare/v0.17.0...v0.18.0) (2026-11-05)


### ⚠ BREAKING CHANGES

* a checkout that names a record store but has no Repository line under ## Workspace is now refused with repository_name_missing instead of warned; add the line the refusal message shows.

### Added

* bound slices to components and require a repository name ([#117](https://github.com/RumyantsevMichael/Prism/issues/117)) ([d1062f8](https://github.com/RumyantsevMichael/Prism/commit/d1062f800b6251c4a4481a41553b16d82b22d7ca)), closes [#48](https://github.com/RumyantsevMichael/Prism/issues/48)
* continue Codex sessions when a browser gate answer arrives ([#104](https://github.com/RumyantsevMichael/Prism/issues/104)) ([8aa3e40](https://github.com/RumyantsevMichael/Prism/commit/8aa3e402e99dd8848c8ddc4f28a664a6053e3a10)), closes [#95](https://github.com/RumyantsevMichael/Prism/issues/95)
* highlight code in source views, code blocks, and previews ([#113](https://github.com/RumyantsevMichael/Prism/issues/113)) ([8beff0a](https://github.com/RumyantsevMichael/Prism/commit/8beff0aeba1a6de1b0badfb3aa832b4582dfc4c4)), closes [#112](https://github.com/RumyantsevMichael/Prism/issues/112)
* keep slice claims across a server restart in the same host session ([#102](https://github.com/RumyantsevMichael/Prism/issues/102)) ([8dc2e0f](https://github.com/RumyantsevMichael/Prism/commit/8dc2e0f54d7bbd8e3b5f3712b5c0482092f9a621)), closes [#91](https://github.com/RumyantsevMichael/Prism/issues/91)
* let a resumed session wait again on its open user gates ([#101](https://github.com/RumyantsevMichael/Prism/issues/101)) ([a7d0b42](https://github.com/RumyantsevMichael/Prism/commit/a7d0b42466bdc645c356064a70770ab2febacfad)), closes [#61](https://github.com/RumyantsevMichael/Prism/issues/61)
* let the coordinator correct a finding's contract clause and close condition ([#100](https://github.com/RumyantsevMichael/Prism/issues/100)) ([9b8b3b0](https://github.com/RumyantsevMichael/Prism/commit/9b8b3b07715479ed9b3d44f94acd11d2c878218b)), closes [#89](https://github.com/RumyantsevMichael/Prism/issues/89) [#63](https://github.com/RumyantsevMichael/Prism/issues/63)
* rebuild an out-of-date code index from the review browser ([#103](https://github.com/RumyantsevMichael/Prism/issues/103)) ([ff9dd44](https://github.com/RumyantsevMichael/Prism/commit/ff9dd44d043a1bfe857d4a8cde7f89ef18a7d7be)), closes [#60](https://github.com/RumyantsevMichael/Prism/issues/60)
* reuse the review app's last port after a restart ([#99](https://github.com/RumyantsevMichael/Prism/issues/99)) ([04716fa](https://github.com/RumyantsevMichael/Prism/commit/04716fa0b2c95dbf280bc653c6dddbd444d0d3ad))
* show a whole file in a side panel from its link preview ([#116](https://github.com/RumyantsevMichael/Prism/issues/116)) ([e043cae](https://github.com/RumyantsevMichael/Prism/commit/e043caed15e7c84178094c8affe201b7479cc12c)), closes [#115](https://github.com/RumyantsevMichael/Prism/issues/115)


### Fixed

* close the chip rule that left the Markdown fold styles unapplied ([#114](https://github.com/RumyantsevMichael/Prism/issues/114)) ([58fe912](https://github.com/RumyantsevMichael/Prism/commit/58fe91211955cc033011f06fffdcf5f60920a281))
* explain that a missing change map does not block a designed slice ([04716fa](https://github.com/RumyantsevMichael/Prism/commit/04716fa0b2c95dbf280bc653c6dddbd444d0d3ad))
* group a shared workspace and keep a fixed order in the project menu ([#107](https://github.com/RumyantsevMichael/Prism/issues/107)) ([b7a62e1](https://github.com/RumyantsevMichael/Prism/commit/b7a62e1d21770ab6d014623871bb95168effdcab)), closes [#106](https://github.com/RumyantsevMichael/Prism/issues/106)
* keep chips and pills on one line in the review app ([#111](https://github.com/RumyantsevMichael/Prism/issues/111)) ([be348e8](https://github.com/RumyantsevMichael/Prism/commit/be348e8d9719b003c0282a6b3a9be3d41039976e)), closes [#110](https://github.com/RumyantsevMichael/Prism/issues/110)
* number ordered lists and fold sections in the Markdown view ([#109](https://github.com/RumyantsevMichael/Prism/issues/109)) ([9401a26](https://github.com/RumyantsevMichael/Prism/commit/9401a26a4b8431189af6bfc4101f23e0de0735dd)), closes [#108](https://github.com/RumyantsevMichael/Prism/issues/108)
* record a same-size edit made just after a commit as uncommitted ([04716fa](https://github.com/RumyantsevMichael/Prism/commit/04716fa0b2c95dbf280bc653c6dddbd444d0d3ad)), closes [#80](https://github.com/RumyantsevMichael/Prism/issues/80) [#98](https://github.com/RumyantsevMichael/Prism/issues/98) [#97](https://github.com/RumyantsevMichael/Prism/issues/97) [#96](https://github.com/RumyantsevMichael/Prism/issues/96) [#62](https://github.com/RumyantsevMichael/Prism/issues/62)
* say that a revised design leaves a blocked slice to be restarted ([04716fa](https://github.com/RumyantsevMichael/Prism/commit/04716fa0b2c95dbf280bc653c6dddbd444d0d3ad))
* suggest add when a planned change names a file that does not exist ([04716fa](https://github.com/RumyantsevMichael/Prism/commit/04716fa0b2c95dbf280bc653c6dddbd444d0d3ad))

## [0.17.0](https://github.com/RumyantsevMichael/Prism/compare/v0.16.0...v0.17.0) (2026-11-04)


### Added

* claim a slice before working on it ([#79](https://github.com/RumyantsevMichael/Prism/issues/79)) ([1a45c35](https://github.com/RumyantsevMichael/Prism/commit/1a45c35427f9848f276ac95129315fa755dbf76d))
* let a cloud session record the user's chat approval of the test command ([#87](https://github.com/RumyantsevMichael/Prism/issues/87)) ([b0d4484](https://github.com/RumyantsevMichael/Prism/commit/b0d44844c81edf707a905a6a5b73406ad197043d))
* name each repository that shares a record store ([#93](https://github.com/RumyantsevMichael/Prism/issues/93)) ([d340f55](https://github.com/RumyantsevMichael/Prism/commit/d340f559c058bf452d0183a4ffe9d1c3ba26069b))
* show slice claims in the review app ([#82](https://github.com/RumyantsevMichael/Prism/issues/82)) ([6b4112b](https://github.com/RumyantsevMichael/Prism/commit/6b4112b18fb922c28c4016ead91cb5a0c5071bdc))
* show the record store, its sync, and code locations in the review app ([#77](https://github.com/RumyantsevMichael/Prism/issues/77)) ([01ed645](https://github.com/RumyantsevMichael/Prism/commit/01ed645138cadd18365fb3395f2b40063f9cf667))


### Fixed

* check dependencies on start, stage tests again on revert, and ignore other slices' staged tests in staleness ([#86](https://github.com/RumyantsevMichael/Prism/issues/86)) ([5151f19](https://github.com/RumyantsevMichael/Prism/commit/5151f1908ed40663d11e9670fb7808ea2c365afa))
* exit the MCP server once its input closes ([#86](https://github.com/RumyantsevMichael/Prism/issues/86)) ([42ebd8c](https://github.com/RumyantsevMichael/Prism/commit/42ebd8c9513c7b050a6844634d9046ca47b3b9ae))
* keep remote store clones in Prism's app folder so Codex can use them ([#84](https://github.com/RumyantsevMichael/Prism/issues/84)) ([93dabe8](https://github.com/RumyantsevMichael/Prism/commit/93dabe894a40aa2cc1c03e5a3124e78e1ffd50f4)), closes [#81](https://github.com/RumyantsevMichael/Prism/issues/81)
* wait for the native helper to exit before the MCP server exits ([#86](https://github.com/RumyantsevMichael/Prism/issues/86)) ([326dafb](https://github.com/RumyantsevMichael/Prism/commit/326dafb85fb2a617b0d963015fb4b37561b5b418))


### Documentation

* close resolved issues from pull request descriptions ([#83](https://github.com/RumyantsevMichael/Prism/issues/83)) ([56cefe2](https://github.com/RumyantsevMichael/Prism/commit/56cefe2cab210e53cd3df94dc49353eae2b60848))
* squash-merge every pull request so the changelog lists each change once ([#92](https://github.com/RumyantsevMichael/Prism/issues/92)) ([6bdce4e](https://github.com/RumyantsevMichael/Prism/commit/6bdce4ebe5880b17f8672825721ad6288b27f8c7))


## [0.16.0](https://github.com/RumyantsevMichael/Prism/compare/v0.15.0...v0.16.0) (2026-11-03)


### ⚠ BREAKING CHANGES

* statePath, reviewPath, deltaPath, and recoveryPath inputs are replaced by initiative and slice identifiers.

### Added

* collect run statistics per wave, slice and initiative ([973f888](https://github.com/RumyantsevMichael/Prism/commit/973f8883e75b82a8322b070cc3a6f127b90abb85))
* link records to their code and merge shared records safely ([#72](https://github.com/RumyantsevMichael/Prism/issues/72)) ([1dd6e5b](https://github.com/RumyantsevMichael/Prism/commit/1dd6e5baa6fd7fd895a12f92c813ca51ab1a5471))
* name the record store by its Git remote and let Prism keep the clone ([#73](https://github.com/RumyantsevMichael/Prism/issues/73)) ([7f23433](https://github.com/RumyantsevMichael/Prism/commit/7f2343354770e3bf1e87ccc5deee09953df8e589))
* new Prism mark in the review app ([0f34458](https://github.com/RumyantsevMichael/Prism/commit/0f344589a98f301ddcb4328bf56fe54342d4618a))
* share machine records through an external record store synced by git ([#57](https://github.com/RumyantsevMichael/Prism/issues/57)) ([76d1771](https://github.com/RumyantsevMichael/Prism/commit/76d1771b37aa12f5e92d5fc2c91d01f093047c8c))


### Documentation

* explain the shared record store and its Git sync ([#71](https://github.com/RumyantsevMichael/Prism/issues/71)) ([c87c170](https://github.com/RumyantsevMichael/Prism/commit/c87c170487e39c2d3887aa004cdf7da673a04937))

## [0.15.0](https://github.com/RumyantsevMichael/Prism/compare/v0.14.1...v0.15.0) (2026-11-02)


### ⚠ BREAKING CHANGES

* Prism machine JSON moves from the plans and roadmap paths into .prism/ on the first record write, and MCP tools take initiative and slice identifiers instead of statePath, reviewPath, deltaPath, and recoveryPath.
* the roadmap skill is removed, designed slices no longer use change maps or design audits, and MCP tools take initiative and slice identifiers instead of record paths.

### Added

* keep machine records under .prism and address them by initiative and slice ([#47](https://github.com/RumyantsevMichael/Prism/issues/47)) ([0466d9b](https://github.com/RumyantsevMichael/Prism/commit/0466d9bcb7f8495e57f77a024dccc02eb99a98b6))
* show which review wave raised each finding ([#46](https://github.com/RumyantsevMichael/Prism/issues/46)) ([0466d9b](https://github.com/RumyantsevMichael/Prism/commit/0466d9bcb7f8495e57f77a024dccc02eb99a98b6))
* thin Prism: one contract per scope, server-verified slices, lean coordinator ([#50](https://github.com/RumyantsevMichael/Prism/issues/50)) ([0466d9b](https://github.com/RumyantsevMichael/Prism/commit/0466d9bcb7f8495e57f77a024dccc02eb99a98b6))


### Fixed

* keep review findings from requiring contradictory or post-completion changes ([#54](https://github.com/RumyantsevMichael/Prism/issues/54)) ([0466d9b](https://github.com/RumyantsevMichael/Prism/commit/0466d9bcb7f8495e57f77a024dccc02eb99a98b6))

## [0.14.1](https://github.com/RumyantsevMichael/Prism/compare/v0.14.0...v0.14.1) (2026-11-01)


### Fixed

* stop upstream changes from blocking reviews with outside_scope ([#55](https://github.com/RumyantsevMichael/Prism/issues/55)) ([3af4764](https://github.com/RumyantsevMichael/Prism/commit/3af476454e27a9bc4bbca4a40a37a8f28f23fdbe))


### Documentation

* convert artifact-conservation requirements to the normative EARS format ([2fc1d81](https://github.com/RumyantsevMichael/Prism/commit/2fc1d816bd644789c17e343d949879dbacbe95c0))

## [0.14.0](https://github.com/RumyantsevMichael/Prism/compare/v0.13.0...v0.14.0) (2026-10-22)


### Added

* branch-named project switcher, initiative view modes, quiet card sources, favicon ([#43](https://github.com/RumyantsevMichael/Prism/issues/43)) ([b193bf8](https://github.com/RumyantsevMichael/Prism/commit/b193bf8404b02126f1232b87455d0bde74eb2bbd))
* open the review browser at session start and replace older-release review apps ([#44](https://github.com/RumyantsevMichael/Prism/issues/44)) ([5d58118](https://github.com/RumyantsevMichael/Prism/commit/5d58118de87f9a8f7530e05f6e4ecbc9fa5872c6))
* show scoped discovery groups whose other copies live outside the scope ([#36](https://github.com/RumyantsevMichael/Prism/issues/36)) ([3c68817](https://github.com/RumyantsevMichael/Prism/commit/3c68817923583e1209c8ee5687dc6f12785294fa))


### Fixed

* keep the indexing chip on one build when sessions wait for the index lock ([#42](https://github.com/RumyantsevMichael/Prism/issues/42)) ([e1ae39e](https://github.com/RumyantsevMichael/Prism/commit/e1ae39e0c741722b51b67584aacec362c032456d))
* keep the review browser layout intact at every window size ([#45](https://github.com/RumyantsevMichael/Prism/issues/45)) ([10faf73](https://github.com/RumyantsevMichael/Prism/commit/10faf7398d146111d9ebe7aae4e8a6536d7af79a))


### Documentation

* shorter README with highlights, plus workflow and review browser guides ([#40](https://github.com/RumyantsevMichael/Prism/issues/40)) ([343cf34](https://github.com/RumyantsevMichael/Prism/commit/343cf34239d83a681167a7661d6ab12a9f0d3e2e))

## [0.13.0](https://github.com/RumyantsevMichael/Prism/compare/v0.12.0...v0.13.0) (2026-10-21)


### Added

* review browser round two and the change map rename ([#37](https://github.com/RumyantsevMichael/Prism/issues/37)) ([ea6704e](https://github.com/RumyantsevMichael/Prism/commit/ea6704e9dee9cd19af2d771ea059edc492e384e3))
* show native index build progress in the review browser ([#39](https://github.com/RumyantsevMichael/Prism/issues/39)) ([cc62b8a](https://github.com/RumyantsevMichael/Prism/commit/cc62b8ac185d71ef2081a2035db191f3eea44fd6))

## [0.12.0](https://github.com/RumyantsevMichael/Prism/compare/v0.11.0...v0.12.0) (2026-10-20)


### Added

* **review:** compact shell with project/worktree label, tabs in the top bar, and stable refresh ([52a756e](https://github.com/RumyantsevMichael/Prism/commit/52a756e6be415b24280656b3653e3684d6fee3b7))
* **review:** review browser UI improvements (shell, swimlanes, links, maximize, search) ([48c3a2d](https://github.com/RumyantsevMichael/Prism/commit/48c3a2d990dd27ad80fe46db4db5d06d25271a2d))
* **review:** swimlane board, in-app Markdown links with contents and previews, maximize, and text search ([4130398](https://github.com/RumyantsevMichael/Prism/commit/4130398d0c8e395bce74f5729a07f318f1c61e8f))


### Fixed

* list every refactor candidate in results and measure refactor discovery recall ([#32](https://github.com/RumyantsevMichael/Prism/issues/32)) ([d25057b](https://github.com/RumyantsevMichael/Prism/commit/d25057b70b8b8b00b2f0ec0bf998902405c61f04))

## [0.11.0](https://github.com/RumyantsevMichael/Prism/compare/v0.10.1...v0.11.0) (2026-10-19)


### Added

* carry unchanged review assessments forward and return an assessment skeleton ([1d20e47](https://github.com/RumyantsevMichael/Prism/commit/1d20e47f5a0f4e34ec8c06a28f2f982171fd8605)), closes [#17](https://github.com/RumyantsevMichael/Prism/issues/17)
* design a shared review app with red tests ([87b16ad](https://github.com/RumyantsevMichael/Prism/commit/87b16add24d0b7f1af768477d8da8714000bb88b))
* estimate active Claude Code session capacity conservatively ([dc1f121](https://github.com/RumyantsevMichael/Prism/commit/dc1f121b2dafdbc85aa3ecb4988487a02c307ef0))
* open prism review in the shared review app and return ([8f5b9d3](https://github.com/RumyantsevMichael/Prism/commit/8f5b9d3ad4bf8b9fc94ad7e4ff885f39e5a1a15a))
* reuse the review viewer credential only after a handoff ([8452908](https://github.com/RumyantsevMichael/Prism/commit/84529080421e978ce65197a9f1455d1453ea5ce9))
* scope correction review to files changed since the previous wave ([c7d123c](https://github.com/RumyantsevMichael/Prism/commit/c7d123c7e17893fd4ddd532b08a6e44a3559c355))
* share one review app across sessions and projects ([2785f97](https://github.com/RumyantsevMichael/Prism/commit/2785f97b17cee9baa9cba5be7b2cc470e8d0faac))
* sign review app control requests and isolate scripts ([e2e64d9](https://github.com/RumyantsevMichael/Prism/commit/e2e64d9a73ef675acc99368641f996158b6cd4bc))
* switch projects in the review app and notify instead of opening a second tab ([8d53127](https://github.com/RumyantsevMichael/Prism/commit/8d531270779a15b054dcf31d4f75aa46760ccbf8))


### Fixed

* accept concept references under a scope written with a trailing slash ([325e508](https://github.com/RumyantsevMichael/Prism/commit/325e50854f813097895735318a59d9e753ca2315))
* bound review app requests and keep registration and links current ([f7e6173](https://github.com/RumyantsevMichael/Prism/commit/f7e61734f82ad2b386675eb6fbb3cd99c7f1328f))
* close the standalone review server when its first presentation fails ([8194185](https://github.com/RumyantsevMichael/Prism/commit/81941859ee1223ded56eb1d1b8705893687de2ae))
* cover later Codex versions with minimum-version profiles ([7b2bb6f](https://github.com/RumyantsevMichael/Prism/commit/7b2bb6f609cdbb84e018a4d5ca75caf2db54ad40))
* hold the Python public-declaration rule until a benchmark measures it ([b87a2b2](https://github.com/RumyantsevMichael/Prism/commit/b87a2b2f4192cb6819f618d878d1abf151a19fc8))
* keep review app discovery paths private ([bf932b8](https://github.com/RumyantsevMichael/Prism/commit/bf932b8277c2ec51b980cb55c71924a2b5764e38))
* keep switcher focus across refreshes and cover the remaining notice and limit rules ([113ef6c](https://github.com/RumyantsevMichael/Prism/commit/113ef6c66edde0dcce66e3ec9f3960fb7080097f))
* keep the review server body reader private ([b0f5f7c](https://github.com/RumyantsevMichael/Prism/commit/b0f5f7cd340fe5c380ef4208fad17c9455964417))
* make active session capacity work on current Codex and Claude Code ([d7da2cf](https://github.com/RumyantsevMichael/Prism/commit/d7da2cfd5a980be8a05c57d99ca822daea487560))
* offer carry-forward from the last wave that holds accepted assessments ([9006cd5](https://github.com/RumyantsevMichael/Prism/commit/9006cd5952578f48b6be4cdec630fff4ee36b0bd))
* read a project's evidence from every store its sessions report ([916a21c](https://github.com/RumyantsevMichael/Prism/commit/916a21cd022a940b4fb658cf8183fcf3b400d8db))
* refuse implementation review waves before an accepted design audit ([aa258bc](https://github.com/RumyantsevMichael/Prism/commit/aa258bc5876f0640730a53c36f1ffd3a86f765a4))
* serve each project's evidence from the store its sessions report ([18ea1fd](https://github.com/RumyantsevMichael/Prism/commit/18ea1fd36e62e98fe486360ad0539f3f4cd1ed47))
* serve the review browser over plain HTTP on loopback ([c450423](https://github.com/RumyantsevMichael/Prism/commit/c450423f961c9fe6952db782ee59ed4b3beb9494))
* stop renewing a project's app lease once it falls back ([64b0c5b](https://github.com/RumyantsevMichael/Prism/commit/64b0c5ba47893046417e7c03a7e0fad746293e85))
* treat public Python declarations as public in the conservation gate ([6d28808](https://github.com/RumyantsevMichael/Prism/commit/6d28808a643a65426eb2961736fe35ed008335ee))


### Documentation

* design the review app project switcher and presentation notice ([e2603f0](https://github.com/RumyantsevMichael/Prism/commit/e2603f011b7578ebc61495ec11aae82d211da531))
* limit viewer credential reuse to a recent handoff in the shared app ADR ([8839090](https://github.com/RumyantsevMichael/Prism/commit/88390900b62d6ef02b8a0ffc51e93b7e461946f6))

## [0.10.1](https://github.com/RumyantsevMichael/Prism/compare/v0.10.0...v0.10.1) (2026-10-15)


### Fixed

* give the review demo seed lanes for every target file ([b9b0233](https://github.com/RumyantsevMichael/Prism/commit/b9b0233031599bc0882da7f39764b0594fcc2f5c))
* keep review browser summaries inside narrow windows and describe gate answer delivery for both hosts ([6ca5508](https://github.com/RumyantsevMichael/Prism/commit/6ca5508cdc87c7aba614602708b16132633397df))
* make native indexing work in cloud sessions and prune stale indexes ([dc99347](https://github.com/RumyantsevMichael/Prism/commit/dc993474ad15653410dd36cd860e6756183d9690))
* mirror the embedding model in the runtime release and prune stale indexes ([f60a3de](https://github.com/RumyantsevMichael/Prism/commit/f60a3dec405203247596acad79344141a0790a7c))
* print usage for prism review --help and report errors without a stack trace ([8a9da8c](https://github.com/RumyantsevMichael/Prism/commit/8a9da8c3556555db4fe04d9eb31ec791883013bb))
* route native asset downloads through the configured HTTPS proxy ([6c8c493](https://github.com/RumyantsevMichael/Prism/commit/6c8c49303ae20c43a3f3998fe4046505eb3c85c7))
* stabilization polish for the review demo, CLI, browser layout, and docs ([09cc63b](https://github.com/RumyantsevMichael/Prism/commit/09cc63b7f136eeda21dfdda445b58d73a48b8ddb))


### Documentation

* correct the review browser start page, certificate trust, and resume note link ([f895215](https://github.com/RumyantsevMichael/Prism/commit/f89521569a1a77ff40abcd7cfd0978e5e9a8a6b6))

## [0.10.0](https://github.com/RumyantsevMichael/Prism/compare/v0.9.0...v0.10.0) (2026-10-14)


### ⚠ BREAKING CHANGES

* map.puml and roadmap.puml are no longer read; initiatives use initiative.json and the roadmap uses roadmap.json, both managed through MCP tools, and the write-map skill no longer exists.

### Added

* act on user gate answers recorded in the review browser ([25718bd](https://github.com/RumyantsevMichael/Prism/commit/25718bd598b151291c203817278ce69e86cc69e2))
* add agent tabs from get_review_url instead of replacing them ([a65bdbc](https://github.com/RumyantsevMichael/Prism/commit/a65bdbc32380ef81a76e90d3c035a4d017dc61ee))
* add repository analysis tools and duplication gates for concept deltas ([e5acca0](https://github.com/RumyantsevMichael/Prism/commit/e5acca079c886490bc5cd177f56a2f535313fa4a))
* answer user gates from the review browser ([e383613](https://github.com/RumyantsevMichael/Prism/commit/e383613bb4518ae7dddf892b5b27f55a6fc8c309))
* drive roadmap and initiative changes through managed records ([0ecda5d](https://github.com/RumyantsevMichael/Prism/commit/0ecda5dd24cc1ef229203f63e9e989cd3ba3557a))
* find same-name units and report complex units ([bc18fe9](https://github.com/RumyantsevMichael/Prism/commit/bc18fe94044e61186f781a858ee39a093af7af8b))
* index repository units as a tree with structural fragments ([804c026](https://github.com/RumyantsevMichael/Prism/commit/804c026b40eb536589a8bf378bc75f089d6eb779))
* manage roadmap and initiative records through MCP tools ([633624f](https://github.com/RumyantsevMichael/Prism/commit/633624fd5921fa98d4da87107eb649e34803d3aa))
* move members that import an owned constant list out of shared literal groups ([85d2ca6](https://github.com/RumyantsevMichael/Prism/commit/85d2ca62d6f803bf31a71ac3e04f03b527dcedd6))
* navigate the review browser by places, scoped trees, and preview tabs ([a11ee79](https://github.com/RumyantsevMichael/Prism/commit/a11ee79d235b2ceaee2c0fe84c3bf7fbf30704ee))
* navigate the review browser by roadmap, initiative, and slice ([21ecc7b](https://github.com/RumyantsevMichael/Prism/commit/21ecc7bfdb8021a238e029f8298efc8c54253f67))
* record orchestrator user gates while they wait on the user ([6c62e2d](https://github.com/RumyantsevMichael/Prism/commit/6c62e2d079cbeb611d3cf3582cf1a56b9a90a095))
* record pending user gates in coordination state ([f2b23f9](https://github.com/RumyantsevMichael/Prism/commit/f2b23f9de57a7a4749480683c46eeb5aec880efa))
* refuse concept delta readiness when additions copy a change into duplicated functions ([c6305a4](https://github.com/RumyantsevMichael/Prism/commit/c6305a4405dc4fc94d0acd45986a339c1035d787))
* refuse concept delta readiness when modifications change copies of a duplicated function separately ([fe41461](https://github.com/RumyantsevMichael/Prism/commit/fe414616e2a23553294fed9349bbf24834100c36))
* render concept deltas, review ledgers, coordination state, and evidence in the review browser ([14ae557](https://github.com/RumyantsevMichael/Prism/commit/14ae5575b69e1b3e9c8b8de260764a80a69fb0db))
* report analysis findings that a change adds in concept delta comparisons ([5add169](https://github.com/RumyantsevMichael/Prism/commit/5add169641646b789af124aae141d7a1b9a353dc))
* report cohesion clusters and shared literal groups ([fece81a](https://github.com/RumyantsevMichael/Prism/commit/fece81a16e270eb129ef9451081e96e99034b848))
* report functions that share rare dependencies across files ([49a2b4b](https://github.com/RumyantsevMichael/Prism/commit/49a2b4b860f05ea642f153ee5a81b00b31e68d15))
* report instruction clients, entry shapes, and repeated key sets in shared literal groups ([c185f0b](https://github.com/RumyantsevMichael/Prism/commit/c185f0b7607c306df90feb9f3a3ef4acbdcbfdd1))
* report module interfaces with unused exports and delegating classes ([16cf1d8](https://github.com/RumyantsevMichael/Prism/commit/16cf1d8f792b60a17bb216252a5e35b0b1675ce2))
* resume orchestration when the user answers a gate in the browser ([84fedd4](https://github.com/RumyantsevMichael/Prism/commit/84fedd49d675bbfa172e98f9946339be7a2dc482))
* retain repository analysis results as receipts ([51585f3](https://github.com/RumyantsevMichael/Prism/commit/51585f3d691ccb34213098a56d69b103976c8dd8))
* show project source files read-only in the review browser ([4c1b7d5](https://github.com/RumyantsevMichael/Prism/commit/4c1b7d5b0b40a8e92dc5a3b4785405ed4a88a687))
* tune shared dependency groups for Go, Rust, Java, C#, and C++ ([1b2026e](https://github.com/RumyantsevMichael/Prism/commit/1b2026e18f6488523fa62496a9c523c76b511145))
* wait for a browser gate answer in a background tool call ([b79a750](https://github.com/RumyantsevMichael/Prism/commit/b79a750380b9483c1bb9ba54dc2c0d3d779645e6))


### Fixed

* explain refused record writes and wait on several gates ([e7ccb42](https://github.com/RumyantsevMichael/Prism/commit/e7ccb4234b2a2383d1cd3222ab82e99c474a1d2e))
* find the root slice in the initiative directory and gate waits on the host ([240b687](https://github.com/RumyantsevMichael/Prism/commit/240b687d8e310dff951344acd7ddf983d3d3e587))
* improve native semantic retrieval quality and preparation time ([4f74276](https://github.com/RumyantsevMichael/Prism/commit/4f7427606c24e2a9f31121cb1a0ee2ad874c4f51))
* keep agents on Prism tools and finish the initiative lifecycle ([8aaeef8](https://github.com/RumyantsevMichael/Prism/commit/8aaeef833c0908fd3960218f128048aa0e140a0d))
* keep review batches on update_review and gate cleanup of uncommitted plans ([44b19f7](https://github.com/RumyantsevMichael/Prism/commit/44b19f74d9145525f7bbee28e4ca697c5cb6625d))
* keep the dependency pairs of moved functions in the detector diff ([815a229](https://github.com/RumyantsevMichael/Prism/commit/815a229510cf7dd64045a2fafbf98e31fc6f589d))
* keep the plugin MCP definition out of project config ([44249fd](https://github.com/RumyantsevMichael/Prism/commit/44249fd6057b6595ae8d9cc9e302d39eeacb3b4c))
* lead refactoring discovery to the repository tools and name expected values in tool errors ([5a6caaa](https://github.com/RumyantsevMichael/Prism/commit/5a6caaa4f17efb694bd109e5e2bc021da674de38))
* list only the refused problems that the error message does not already state ([f93f08a](https://github.com/RumyantsevMichael/Prism/commit/f93f08ad080713525284cf5dae313e996ec39a1b))
* list refused review problems, check lane coverage and reviewPath early, and keep snapshots stable when ignored files are force-added ([13babad](https://github.com/RumyantsevMichael/Prism/commit/13babad6280b156bb876b1c31c1aaa4eeee025b0))
* match review scopes written with a trailing slash ([b727056](https://github.com/RumyantsevMichael/Prism/commit/b727056e7e7663267707038f81ae565314c7159d))
* reduce review assessments for planned private units and whole-file convergence ([7a79b7e](https://github.com/RumyantsevMichael/Prism/commit/7a79b7e607cde9bd6496abf18ccb73b1412481b2))
* remove downloaded runtime archives after extraction and prune stale native assets ([07d4e48](https://github.com/RumyantsevMichael/Prism/commit/07d4e4893f76e97eca0f4a4e45c605c31696f7fc))
* remove review harness friction and share one safety unit between the session stores ([568dc18](https://github.com/RumyantsevMichael/Prism/commit/568dc18542a041385db9b94aebb347570a2c2be8))
* report native semantic capabilities, bound provider diagnostics, and accept trailing slashes in path filters ([ed86118](https://github.com/RumyantsevMichael/Prism/commit/ed86118792240ac08c23373f42dda0d820df65b3))
* resolve Markdown links through explicit anchors and name unresolved structure ([257ac3f](https://github.com/RumyantsevMichael/Prism/commit/257ac3f19d46ebafe6edce0d042e0503a02e32b5))
* say why a review wave cannot be accepted ([dab678b](https://github.com/RumyantsevMichael/Prism/commit/dab678b650b94a07ec4498fa53135ff22d868395))
* share review browser reads across one refresh ([ee93332](https://github.com/RumyantsevMichael/Prism/commit/ee93332cd85c79df7313a637fd39b5c426e41c50))
* state the root slice folder, roadmap acceptance, and wait fallbacks ([da46edf](https://github.com/RumyantsevMichael/Prism/commit/da46edff3f126253938228371e2cf04949d02dc6))
* sync decision history records to disk before publishing them ([b51b0d9](https://github.com/RumyantsevMichael/Prism/commit/b51b0d9db3adc7aab14c97d7b2ac784659124458))
* treat new private units in planned spans and new planned files as implementation detail, and name whole-file convergence ([aa962c9](https://github.com/RumyantsevMichael/Prism/commit/aa962c9593e6dfc062f944f72b0c6dc70ca60363))


### Documentation

* accept the records ADR, propose the user gate ADR, add an upgrade guide ([5754a9a](https://github.com/RumyantsevMichael/Prism/commit/5754a9a685434d0644af098d603f8be7cfe6921e))


### Changed

* name structural source units separately from concepts ([1ba4e3c](https://github.com/RumyantsevMichael/Prism/commit/1ba4e3c38e75ddb8c02c9acf0fe1687618bcb291))
* separate runtime sources from shipped output ([#12](https://github.com/RumyantsevMichael/Prism/issues/12)) ([ab2d44c](https://github.com/RumyantsevMichael/Prism/commit/ab2d44c6c48bfc8ba539b4893d38aa5fd7c12455))
* share one safety unit between the session stores ([0052a40](https://github.com/RumyantsevMichael/Prism/commit/0052a4008c5327c30cf5c3b257a94dadaf12cd3b))

## [0.9.0](https://github.com/RumyantsevMichael/Prism/compare/v0.8.0...v0.9.0) (2026-10-05)


### Added

* add native semantic discovery and verified refactoring workflows ([67c30e4](https://github.com/RumyantsevMichael/Prism/commit/67c30e431f07f365b01ba8c92ae59c641e99c638))


### Fixed

* raise PlantUML browser render limit ([b86f126](https://github.com/RumyantsevMichael/Prism/commit/b86f126a18b48bd6d6c614a23c2a75bdb234938d))
* separate orchestration flow from invariants ([604c2ef](https://github.com/RumyantsevMichael/Prism/commit/604c2ef7e1287360f25024cd25b86ea7bc74dd36))
* verify refactoring flows and automate complete releases ([aa12522](https://github.com/RumyantsevMichael/Prism/commit/aa125220c2cd5833fbe6622688245fcdc365c636))

## [0.8.0](https://github.com/RumyantsevMichael/Prism/compare/v0.7.0...v0.8.0) (2026-09-24)


### Added

* add autonomy and agent-flow controls ([b27c062](https://github.com/RumyantsevMichael/Prism/commit/b27c0629494ab8c270b4f7e69244ad77d4411361))
* add coordination state MCP tools ([f58100c](https://github.com/RumyantsevMichael/Prism/commit/f58100c3443c1249537c01f984ef01f62fadef49))
* add repository intelligence layer ([28f421c](https://github.com/RumyantsevMichael/Prism/commit/28f421cd90b124878917f69249ea6e10b9ac44f6))
* configure CodeNib command in workflow settings ([042bbf4](https://github.com/RumyantsevMichael/Prism/commit/042bbf415852ca93bbb2890e16dcdcadb1d6047b))
* make review viewer stateful ([fdf3b62](https://github.com/RumyantsevMichael/Prism/commit/fdf3b62674cf6ea2d65e60dabac1cde9cfb9d076))


### Fixed

* bridge Codex session data to active tools ([c6d3a01](https://github.com/RumyantsevMichael/Prism/commit/c6d3a012c6ec9582c21070f528428286ec0e2993))
* centralize worker lifetime guidance ([6955490](https://github.com/RumyantsevMichael/Prism/commit/6955490a6e7a7f1095f430f7fc2795203cd30065))
* clarify direct worker communication lifecycle ([fdac0ff](https://github.com/RumyantsevMichael/Prism/commit/fdac0ffa089d783e52f2e65489e99489e13a181a))
* clarify repository intelligence providers ([c84e6b4](https://github.com/RumyantsevMichael/Prism/commit/c84e6b4d1e5fa4d0ad142b1116bac32616ef0f90))
* resolve active Codex capacity from runtime facts ([b8fb7d9](https://github.com/RumyantsevMichael/Prism/commit/b8fb7d94c44da2c02341a87c165a19e2ec2e4df3))

## [0.7.0](https://github.com/RumyantsevMichael/Prism/compare/v0.6.0...v0.7.0) (2026-09-09)


### ⚠ BREAKING CHANGES

* Child slice folders contain outcome records while orchestration owns map relationships. C4 diagrams live in slice folders, and findings remain authoritative in their review lanes.
* Remove write-handoff, write-build-plan, and validate-artifacts. Replace the prior track specification format with compact slice records.

### Added

* adopt code-centered slice delivery workflow ([63156ec](https://github.com/RumyantsevMichael/Prism/commit/63156ecc2cd2fbb40f8203f1d715bcc316db0118))
* adopt minimal recursive workflow skills ([3399dbe](https://github.com/RumyantsevMichael/Prism/commit/3399dbe87220c73a0526e46b945579b7503343bb))
* adopt simplified SDM skills ([a3498b4](https://github.com/RumyantsevMichael/Prism/commit/a3498b4961b5ef4dd1306d856d44c8b9487e148a))
* checkpoint slices around review phases ([e3b48f0](https://github.com/RumyantsevMichael/Prism/commit/e3b48f08a4ae8d00dd624b7ed3e74f427276ac8b))
* improve Prism orchestration and review ([a153730](https://github.com/RumyantsevMichael/Prism/commit/a153730c46f06bc9a37ae79349663e2fa104a665))
* let implementation reviews add regression probes ([7c63db8](https://github.com/RumyantsevMichael/Prism/commit/7c63db833775960f3c0397b305dad31dce5cf082))
* preserve executable design artifacts after fit ([cb57dae](https://github.com/RumyantsevMichael/Prism/commit/cb57dae034b5d6163f5dfac57f08272ca999517e))
* refine orchestration operations and child supervision ([fc539be](https://github.com/RumyantsevMichael/Prism/commit/fc539bed022c4e745867e500c6bb7c559ba62bd9))
* simplify orchestration state ([348c18d](https://github.com/RumyantsevMichael/Prism/commit/348c18dcbaf509b7ffd90aa9a6f8c06ecdfb4b3c))
* slim workflow skill and unify review flow ([79ae2ac](https://github.com/RumyantsevMichael/Prism/commit/79ae2acad520f734658e509657bdd4d845d3d288))


### Fixed

* align skills with SDM workflow rules ([d278646](https://github.com/RumyantsevMichael/Prism/commit/d278646e912fdca8cc15aa8610ddfccae26cd52d))
* **review:** scope high-risk review lanes ([6bbac7d](https://github.com/RumyantsevMichael/Prism/commit/6bbac7d4a8ae21b0d8bbe732a800935fe6238f66))
* **workflow:** add design audits and exhaustive review gates ([7cac3e6](https://github.com/RumyantsevMichael/Prism/commit/7cac3e6007e4fb8b1c6981529c7916c08bb86b88))
* **workflow:** add explicit model routing policy ([0225763](https://github.com/RumyantsevMichael/Prism/commit/022576314bbe8b3d9fb19b1cb62101386f37fc40))
* **workflow:** batch artifact review and streamline verification ([5dc1053](https://github.com/RumyantsevMichael/Prism/commit/5dc10537ed86ef4696a6d56c128b0533ccfa3345))

## [0.6.0](https://github.com/RumyantsevMichael/Prism/compare/v0.5.2...v0.6.0) (2026-08-13)


### Added

* decouple design tracks from implementation tasks ([b7be329](https://github.com/RumyantsevMichael/Prism/commit/b7be3291c6c6b7f3cfd22eacbc404dba257a65e4))


### Fixed

* improve artifact review navigation and gates ([d240c12](https://github.com/RumyantsevMichael/Prism/commit/d240c122f6178fb04da377edc1860addbe83057c))

## [0.5.2](https://github.com/RumyantsevMichael/Prism/compare/v0.5.1...v0.5.2) (2026-08-12)


### Fixed

* use consumer root for review server ([559f661](https://github.com/RumyantsevMichael/Prism/commit/559f661323ba3ced818ee733c99073d926dab733))

## [0.5.1](https://github.com/RumyantsevMichael/Prism/compare/v0.5.0...v0.5.1) (2026-08-12)


### Fixed

* use consumer root for review server ([43e0c61](https://github.com/RumyantsevMichael/Prism/commit/43e0c610ae3d37483e74e35dd0df8e2b6faa9fc4))

## [0.5.0](https://github.com/RumyantsevMichael/Prism/compare/v0.4.0...v0.5.0) (2026-08-12)


### Added

* add PlantUML artifact review workflow ([22ec0b0](https://github.com/RumyantsevMichael/Prism/commit/22ec0b0819a00b9e8666f6effed7c4b3d7c2364d))
* polish artifact review interface ([c54515f](https://github.com/RumyantsevMichael/Prism/commit/c54515f310a3cd503f8e8a223334f0c5ee3392fb))

## [0.4.0](https://github.com/RumyantsevMichael/Prism/compare/v0.3.0...v0.4.0) (2026-08-11)


### Added

* replace ideation ADRs with EARS requirements ([b081658](https://github.com/RumyantsevMichael/Prism/commit/b0816585f845258c0eb01ca924bd4ec19107a168))


### Documentation

* rewrite README for Codex support ([c3ab537](https://github.com/RumyantsevMichael/Prism/commit/c3ab53749d68c2c0dc322786d7555ad7be0fb54d))

## [0.3.0](https://github.com/RumyantsevMichael/Prism/compare/v0.2.0...v0.3.0) (2026-08-07)


### ⚠ BREAKING CHANGES

* add native Codex support and portable workflow

### Added

* add native Codex support and portable workflow ([1509b17](https://github.com/RumyantsevMichael/Prism/commit/1509b177524eaabc577c53f595f5f9b656b6f304))
* fork drafters, isolate validation, and loop design until the spec holds ([91f009b](https://github.com/RumyantsevMichael/Prism/commit/91f009b9274848d3924b0cae8c25d0dbe9b64d6e))
* merge the fork-drafters validation loop into main ([5a49aec](https://github.com/RumyantsevMichael/Prism/commit/5a49aec26b520398fd078d34975c3526f6d88421))
* single validation pass, unblocked ADR acceptance, recorded OPEN resolutions ([681c28b](https://github.com/RumyantsevMichael/Prism/commit/681c28b4482fd72781cc13d6dc0a24f9015a6bf2))


### Fixed

* normalize skill prose to one sentence per line and plain dashes ([8ea966a](https://github.com/RumyantsevMichael/Prism/commit/8ea966a4a4dfc6e2d879d776e549bd5c1c9f2cd0))
* normalize skill prose to one sentence per line and plain dashes ([f919db6](https://github.com/RumyantsevMichael/Prism/commit/f919db6c6469002f4f54f10a6ef2995bfb671003))
* omit local paths from benchmark records ([e6802e4](https://github.com/RumyantsevMichael/Prism/commit/e6802e45d4c12f6b28d3341ec7ad112b95d82ca0))


### Documentation

* point CONTRIBUTING at the benchmark ([753a15f](https://github.com/RumyantsevMichael/Prism/commit/753a15f400904a4614d83089083d3bf6c8debffb))
* point CONTRIBUTING at the benchmark ([d0dc550](https://github.com/RumyantsevMichael/Prism/commit/d0dc550e8e9ea9bd503a8b27c131ca21541b6b8b))

## [0.2.0](https://github.com/RumyantsevMichael/Prism/compare/v0.1.0...v0.2.0) (2026-07-19)


### ⚠ BREAKING CHANGES

* the skill namespace changes from lux: to prism:, so /lux:design is now /prism:design. The marketplace and plugin are both renamed, which invalidates existing enabledPlugins keys. Done before first publish, so no installed users are affected.

### Added

* rename plugin from lux to prism ([e0d4345](https://github.com/RumyantsevMichael/Prism/commit/e0d43450448ced011dedd58d202fe69b33f85480))


### Documentation

* add prism banner to the README header ([8eeb1a4](https://github.com/RumyantsevMichael/Prism/commit/8eeb1a497210e0e19a2ff076b2c94f75446c396b))
* make CHANGELOG a generated artifact ([1efa276](https://github.com/RumyantsevMichael/Prism/commit/1efa27606801a20be5cbb507344f79c47c5e5709))

## [0.1.0] - 2026-07-19

### Added

- Session skills: `roadmap`, `ideate`, `plan`, `design`, `implement`, `orchestrate`.
- Authoring sub-skills: `write-adr`, `write-build-plan`, `write-contracts`, `write-feature`, `write-handoff`, `write-step-definitions`, `write-user-docs`.
- `validate-artifacts` for adversarial pre-code spec validation.
- `workflow` overview skill covering the session map, cross-session lifecycles, and durable-artifact rules.
- `workflow-init` to interview a project and write `.claude/workflow-config.md`.
- Plugin and marketplace manifests, so the repo installs as a Claude Code plugin.

[0.1.0]: https://github.com/RumyantsevMichael/Prism/releases/tag/v0.1.0
