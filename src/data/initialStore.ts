import type { StudioStore } from '../types/studio.ts';

export function createInitialStudioStore(): StudioStore {
  const now = new Date().toISOString();
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();

  return {
    projects: [
      {
        id: 'proj_hiya_psychology',
        title: 'Bakit Tayo Nahihiya? (Psychology of Hiya)',
        description:
          'Deep-dive Taglish video essay exploring Filipino social anxiety, Virgilio Enriquez’s Sikolohiyang Pilipino concept of Hiya, and practical ways to build quiet confidence.',
        category: 'Long-form Video',
        status: 'Scripting',
        createdAt: fiveDaysAgo,
        updatedAt: twoHoursAgo,
      },
      {
        id: 'proj_rogers_regard',
        title: 'Rogers — Person-Centered Self-Acceptance',
        description:
          'Translating Carl Rogers’ unconditional positive regard and congruence into relatable Taglish self-understanding frameworks for young Filipino creators and students.',
        category: 'Research',
        status: 'Researching',
        createdAt: twoDaysAgo,
        updatedAt: oneDayAgo,
      },
      {
        id: 'proj_silent_boundaries',
        title: 'Saying No Without Guilt (Taglish Short)',
        description:
          '60-second visual storytelling breakdown on emotional boundaries in Filipino family and friend dynamics.',
        category: 'Short-form Video',
        status: 'Storyboarding',
        createdAt: twoDaysAgo,
        updatedAt: twoDaysAgo,
      },
    ],
    references: [
      {
        id: 'ref_rogers_pct',
        projectId: 'proj_rogers_regard',
        title: 'Rogers — Person-Centered Therapy & Congruence',
        url: 'https://www.simplypsychology.org/client-centred-therapy.html',
        creator: 'Carl Rogers / Archive Notes',
        category: 'Research Documents',
        description:
          'Core conditions for psychological growth: empathy, congruence (genuineness), and unconditional positive regard — why self-acceptance precedes behavioral change.',
        transcript:
          'Key takeaway for CuriousPsychty script: When the gap between Ideal Self and Real Self becomes too wide, anxiety and performative people-pleasing take over. Congruence means "Maging ikaw kung sino ka" without wearing social armor.',
        notes:
          'Connect directly to our channel tagline: "Maging ikaw kung sino ka." Contrast Rogers’ congruence with social media comparison.',
        tags: ['Carl Rogers', 'Humanistic Psychology', 'Self-Acceptance'],
        createdAt: twoHoursAgo,
      },
      {
        id: 'ref_enriquez_hiya',
        projectId: 'proj_hiya_psychology',
        title: 'Sikolohiyang Pilipino: Re-examining Hiya and Pakikipagkapwa',
        url: 'https://journals.upd.edu.ph/',
        creator: 'Virgilio Enriquez / Research Synthesis',
        category: 'Articles',
        description:
          'Clarifies that "Hiya" is not simply Western "shame"—with different affixes (nakakahiya, mahiyain, kahihiyan), it functions as social sensitivity and propriety.',
        transcript:
          'Note: Distinguish healthy social awareness (pakikiramdam) from paralyzing fear of judgment (labis na takot mapahiya).',
        notes: 'Use clear visual metaphor of a mirror vs a spotlight in Act 2.',
        tags: ['Sikolohiyang Pilipino', 'Hiya', 'Social Skills'],
        createdAt: oneDayAgo,
      },
      {
        id: 'ref_pacing_essay',
        projectId: 'proj_hiya_psychology',
        title: 'Visual Essay Pacing & Monochrome Silhouettes Reference',
        url: 'https://www.youtube.com/',
        creator: 'CuriousPsychty Archive',
        category: 'YouTube Videos',
        description:
          'Reference breakdown for 3-beat minimalist line-art transitions, pause timing before emotional reframes, and low-clutter visual focus.',
        transcript:
          '[00:00] Hook question on black canvas.\n[00:14] Minimal character silhouette enters frame.\n[00:32] Quiet beat of silence before revealing core psychological insight.',
        notes: 'Keep cuts calm: 4 to 6 seconds per storyboard beat during reflective moments.',
        tags: ['Pacing', 'Minimalist Visuals', 'Editing'],
        createdAt: twoDaysAgo,
      },
    ],
    scripts: [
      {
        id: 'scr_hiya_main',
        projectId: 'proj_hiya_psychology',
        title: 'Bakit Tayo Nahihiya? — Main Script',
        videoType: 'Long-form Video',
        topic: 'Social anxiety, Filipino Hiya, and building authentic self-trust',
        targetAudience: 'Filipino young adults (18–30) navigating social pressure and self-doubt',
        status: 'Draft',
        content: `[HOOK — 0:00 to 0:25]
Minsan ba, may gusto kang sabihin sa isang room—pero pinili mong manahimik na lang kasi baka magmukha kang weird, mayabang, o mali?

Hindi ka mahina. At hindi lang ito simpleng "shyness." Sa psychology, at lalo na sa konteksto natin bilang Pilipino, malalim ang ugat ng tinatawag nating HIYA.

[ACT 1 — THE MISUNDERSTOOD EMOTION]
Madalas nating isipin na ang hiya ay katumbas ng shame. Pero ayon sa Sikolohiyang Pilipino, ang hiya ay hindi laging negatibo. Isa itong social radar—ang kakayahan nating maramdaman ang pakikiramdam ng iba.

Ang problema, kapag sobrang lakas ng radar na 'yan, nagiging spotlight effect siya. Pakiramdam natin, lahat ng tao ay nakatingin at naghihintay ng pagkakamali natin.

[ACT 2 — WHY WE OVERTHINK]
Tatlong dahilan kung bakit nag-o-overload ang social radar natin:
1. Fear of breaking pakikisama — takot tayong ma-label na "iba" o "bida-bida."
2. Conditional acceptance — lumaki tayong pinupuri lang kapag tahimik o sumusunod.
3. Confusing confidence with loudness — akala natin kailangan mong maging extrovert para maging confident.

[ACT 3 — THE REFRAME]
Hindi mo kailangang tanggalin ang hiya. Kailangan mo lang ibalik siya sa tamang lugar: mula sa takot sa sasabihin ng iba, patungo sa respeto sa sarili mong boses.

Maging ikaw kung sino ka—kahit tahimik, kahit nanginginig pa ang boses sa simula.`,
        notes:
          'Delivery tone: calm, warm, conversational Taglish. Leave 1.5s pause after "Maging ikaw kung sino ka."',
        currentVersionId: 'ver_hiya_v2',
        createdAt: twoDaysAgo,
        updatedAt: twoHoursAgo,
      },
      {
        id: 'scr_boundaries_short',
        projectId: 'proj_silent_boundaries',
        title: 'Saying No Without Guilt — 60s Short',
        videoType: 'Short-form Video',
        topic: 'Emotional boundaries in Filipino relationships',
        targetAudience: 'People-pleasers and tired eldest siblings / breadwinners',
        status: 'Review',
        content: `[0:00 - 0:08]
Kapag sinabi mong "Hindi ko kaya ngayon," bakit parang ikaw pa ang may kasalanan?

[0:08 - 0:28]
Kasi marami sa atin ang tinuruan na ang pagmamahal ay laging "oo." Pero sa psychology, ang boundary ay hindi pader para itaboy ang tao—ito ay linya para mapanatili ang respeto.

[0:28 - 0:48]
Subukan ito next time:
Imbes na mag-explain ng mahaba, sabihin lang: "Gusto kitang tulungan, pero puno na ang schedule ko ngayong linggo."

[0:48 - 0:60]
Ang taong totoong nagpapahalaga sa'yo, rerespetuhin ang limitasyon mo.`,
        notes: 'Keep subtitles crisp white centered on lower third.',
        currentVersionId: 'ver_boundaries_v1',
        createdAt: twoDaysAgo,
        updatedAt: oneDayAgo,
      },
    ],
    scriptVersions: [
      {
        id: 'ver_hiya_v1',
        scriptId: 'scr_hiya_main',
        versionNumber: 1,
        label: 'Initial Outline & Hook',
        content: `[HOOK]
Bakit ba ang hirap magsalita kapag maraming tao? Let's talk about the psychology of hiya.

[OUTLINE]
- Define hiya vs Western shame
- Explain spotlight effect
- 3 practical shifts for quiet confidence`,
        summary: 'Initial 3-point outline before expanding Taglish conversational hook.',
        createdAt: twoDaysAgo,
      },
      {
        id: 'ver_hiya_v2',
        scriptId: 'scr_hiya_main',
        versionNumber: 2,
        label: 'Expanded Taglish Draft',
        content: `[HOOK — 0:00 to 0:25]
Minsan ba, may gusto kang sabihin sa isang room—pero pinili mong manahimik na lang kasi baka magmukha kang weird, mayabang, o mali?

Hindi ka mahina. At hindi lang ito simpleng "shyness." Sa psychology, at lalo na sa konteksto natin bilang Pilipino, malalim ang ugat ng tinatawag nating HIYA.

[ACT 1 — THE MISUNDERSTOOD EMOTION]
Madalas nating isipin na ang hiya ay katumbas ng shame. Pero ayon sa Sikolohiyang Pilipino, ang hiya ay hindi laging negatibo. Isa itong social radar—ang kakayahan nating maramdaman ang pakikiramdam ng iba.

Ang problema, kapag sobrang lakas ng radar na 'yan, nagiging spotlight effect siya. Pakiramdam natin, lahat ng tao ay nakatingin at naghihintay ng pagkakamali natin.

[ACT 2 — WHY WE OVERTHINK]
Tatlong dahilan kung bakit nag-o-overload ang social radar natin:
1. Fear of breaking pakikisama — takot tayong ma-label na "iba" o "bida-bida."
2. Conditional acceptance — lumaki tayong pinupuri lang kapag tahimik o sumusunod.
3. Confusing confidence with loudness — akala natin kailangan mong maging extrovert para maging confident.

[ACT 3 — THE REFRAME]
Hindi mo kailangang tanggalin ang hiya. Kailangan mo lang ibalik siya sa tamang lugar: mula sa takot sa sasabihin ng iba, patungo sa respeto sa sarili mong boses.

Maging ikaw kung sino ka—kahit tahimik, kahit nanginginig pa ang boses sa simula.`,
        summary: 'Added Sikolohiyang Pilipino distinction and spotlight effect metaphor.',
        createdAt: twoHoursAgo,
      },
      {
        id: 'ver_boundaries_v1',
        scriptId: 'scr_boundaries_short',
        versionNumber: 1,
        label: 'First 60s Cut',
        content: `[0:00 - 0:08]
Kapag sinabi mong "Hindi ko kaya ngayon," bakit parang ikaw pa ang may kasalanan?

[0:08 - 0:28]
Kasi marami sa atin ang tinuruan na ang pagmamahal ay laging "oo." Pero sa psychology, ang boundary ay hindi pader para itaboy ang tao—ito ay linya para mapanatili ang respeto.

[0:28 - 0:48]
Subukan ito next time:
Imbes na mag-explain ng mahaba, sabihin lang: "Gusto kitang tulungan, pero puno na ang schedule ko ngayong linggo."

[0:48 - 0:60]
Ang taong totoong nagpapahalaga sa'yo, rerespetuhin ang limitasyon mo.`,
        summary: 'Initial tight 60-second short script.',
        createdAt: oneDayAgo,
      },
    ],
    storyboardScenes: [
      {
        id: 'scn_hiya_1',
        projectId: 'proj_hiya_psychology',
        scriptId: 'scr_hiya_main',
        sceneNumber: 1,
        narration:
          'Minsan ba, may gusto kang sabihin sa isang room—pero pinili mong manahimik na lang?',
        visualDescription:
          'Monochrome silhouette of a lone figure standing in a quiet dark room while faint circular echoes pulse outward from an unspoken speech line.',
        characterOrObject: 'Protagonist silhouette + minimal geometric chairs',
        cameraMovement: 'Slow push-in toward center figure',
        animationDirection: 'Subtle 2px breathing motion; outer room outlines fade softly into shadow',
        transition: 'Hard cut to black beat (0.4s)',
        productionNotes: 'Keep contrast pure white line-art on #050505 background.',
      },
      {
        id: 'scn_hiya_2',
        projectId: 'proj_hiya_psychology',
        scriptId: 'scr_hiya_main',
        sceneNumber: 2,
        narration:
          'Ang problema, kapag sobrang lakas ng radar na iyan, nagiging spotlight effect siya.',
        visualDescription:
          'Top-down schematic view: a sharp white spotlight cone locks onto one figure while surrounding silhouettes remain blurred and looking elsewhere.',
        characterOrObject: 'Spotlight cone + 6 background silhouettes',
        cameraMovement: 'Vertical crane pull-back revealing the full room',
        animationDirection: 'Surrounding silhouettes turn away smoothly to show nobody is actually staring',
        transition: 'Dissolve into brain diagram',
        productionNotes: 'Visual punchline: spotlight shrinks as camera pulls wide.',
      },
      {
        id: 'scn_boundaries_1',
        projectId: 'proj_silent_boundaries',
        scriptId: 'scr_boundaries_short',
        sceneNumber: 1,
        narration:
          'Ang boundary ay hindi pader para itaboy ang tao—ito ay linya para mapanatili ang respeto.',
        visualDescription:
          'A thick brick wall dissolves into a single clean luminous white hairline separating two balanced minimalist figures.',
        characterOrObject: 'Two monochrome figures + hairline boundary',
        cameraMovement: 'Static centered 9:16 frame',
        animationDirection: 'Morph wall blocks into a single crisp horizontal line',
        transition: 'Slide up to actionable example card',
        productionNotes: 'Vertical 9:16 framing for Shorts/Reels.',
      },
    ],
    thumbnailConcepts: [
      {
        id: 'thm_hiya_concept',
        projectId: 'proj_hiya_psychology',
        title: 'The Quiet Spotlight (Hiya)',
        videoTopic: 'Bakit Tayo Nahihiya? (Psychology of Hiya)',
        mainVisualConcept:
          'Monochrome side-profile illustration of a young creator looking down inside a stark white cone of light against pitch-black space, faint eyes sketching the background.',
        textOverlay: 'BAKIT KA NAHIHIYA?',
        compositionNotes:
          'Rule of thirds: Subject on right third facing left; bold 3-word white headline stacked cleanly on upper-left negative space.',
        colorAndLightingNotes:
          'Pure black (#050505) backdrop, crisp rim-lighting on hair and shoulders, high-contrast white typography with zero clutter.',
        referenceImageUrls: [],
        versions: [
          {
            id: 'tver_1',
            versionNumber: 1,
            label: 'Minimalist Text-Left v1',
            mainVisualConcept:
              'Centered silhouette inside circular spotlight with brain outline behind.',
            textOverlay: 'HINDI KA MAHINA.',
            compositionNotes: 'Center-weighted symmetry, large bottom caption.',
            colorAndLightingNotes: 'High contrast B&W monochrome.',
            createdAt: twoDaysAgo,
          },
          {
            id: 'tver_2',
            versionNumber: 2,
            label: 'Asymmetric Spotlight v2',
            mainVisualConcept:
              'Monochrome side-profile inside a stark white cone of light against pitch-black space.',
            textOverlay: 'BAKIT KA NAHIHIYA?',
            compositionNotes:
              'Subject on right third facing left; bold 3-word white headline on upper-left.',
            colorAndLightingNotes:
              'Pure black backdrop with crisp rim-light silhouette.',
            createdAt: twoHoursAgo,
          },
        ],
        updatedAt: twoHoursAgo,
      },
    ],
    notes: [
      {
        id: 'note_hook_rule',
        projectId: 'proj_hiya_psychology',
        title: 'Taglish Hook Cadence Reminder',
        content:
          'Open every CuriousPsychty video with a felt-sense question ("Minsan ba...") before introducing any psychological term.',
        pinned: true,
        createdAt: twoDaysAgo,
        updatedAt: twoHoursAgo,
      },
      {
        id: 'note_audio_check',
        title: 'Mic & Room Tone Checklist',
        content:
          'Record voiceovers after 10 PM for zero street noise. Keep voice pace steady at ~135 WPM for reflective sections.',
        pinned: false,
        createdAt: oneDayAgo,
        updatedAt: oneDayAgo,
      },
    ],
    conversations: [
      {
        id: 'conv_welcome',
        title: 'Hiya Script Hook Brainstorm',
        contextType: 'Script Context',
        projectId: 'proj_hiya_psychology',
        messages: [
          {
            id: 'msg_init_1',
            role: 'assistant',
            content:
              'Welcome back to Personal AI Studio, CuriousPsychty. I am ready to help with Taglish psychology scripts, Sikolohiyang Pilipino research with Google Search grounding, storyboard scene breakdowns, and thumbnail concepts. Select a context mode above or link a project to begin.',
            createdAt: twoHoursAgo,
          },
        ],
        updatedAt: twoHoursAgo,
      },
    ],
    settings: createDefaultUserSettings(),
    notifications: [
      {
        id: 'notif_1',
        title: 'Script draft updated',
        detail: 'Bakit Tayo Nahihiya? — Main Script saved as Version 2.',
        section: 'scripts',
        createdAt: twoHoursAgo,
        read: false,
      },
      {
        id: 'notif_2',
        title: 'New research reference added',
        detail: 'Rogers — Person-Centered Therapy & Congruence linked to project.',
        section: 'references',
        createdAt: oneDayAgo,
        read: false,
      },
    ],
  };
}

export function createDefaultUserSettings() {
  return {
    creatorName: 'CuriousPsychty',
    creatorEmail: '',
    creatorRoleLabel: 'Creator • Researcher',
    profileAvatarUrl: '',
    tagline: 'Build. Learn. Create. Grow.',
    quote: 'Maging ikaw kung sino ka.',
    defaultLanguage: 'Taglish (Filipino + English)',
    compactDensity: false,
    reducedMotion: false,
    defaultModel: 'gemini-4-hydrogen' as const,
    enableSearchGrounding: true,
    youtubeChannelHandle: '@CuriousPsychty',
    youtubeChannelId: '',
    aiResponseStyle: 'Balanced' as const,
    referencePriority: true,
    contextRetrievalMode: 'focused' as const,
    sharedProjectIntelligence: true,
    requireApprovalForDestructive: true,
    aiToolPermissions: {
      script: true,
      storyboard: true,
      thumbnail: true,
      reference: true,
      analytics: true,
      fileManager: true,
    },
    defaultProjectMode: 'auto' as const,
    defaultProjectId: '',
    autoSaveEnabled: true,
    autoVersionHistory: true,
    defaultFileHandling: 'ai_label_and_extract' as const,
    notificationPrefs: {
      completedTasks: true,
      failedTasks: true,
      pendingApprovals: true,
      aiActivity: true,
      fileUploads: true,
      systemAlerts: true,
    },
    privacyPrefs: {
      allowWebGrounding: true,
      allowReferenceSharingAcrossAssistants: true,
      auditLoggingEnabled: true,
    },
  };
}
