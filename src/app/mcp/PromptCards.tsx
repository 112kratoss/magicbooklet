import { SectionHeader, Surface, Text } from '@/components/DesignSystem';

import PromptActions from './PromptActions';
import astronaut from './media/astronaut-and-pigeons.webp';
import balloons from './media/balloons-at-dawn.webp';
import bookshop from './media/bookshop-in-the-rain.webp';
import fox from './media/fox-in-the-snow.webp';
import ramen from './media/ramen.webp';
import shotIn3d from './media/shot-in-3d.webp';
import { pictureProps } from './picture';

/**
 * Prompts to send as they are, one for each thing an agent can do here. A prompt that spends
 * credits asks for the price first, one that posts has the agent check with the person first, and
 * none leans on a file dropped into the chat, which not every app can hand to a server, or on
 * anything said before: a card's button opens an empty chat.
 */
export const PROMPTS = [
  {
    title: 'Make a picture',
    prompt: 'Make a picture on Magic Booklet: a red fox asleep in fresh snow between birch trees, soft morning light, 3:4. Tell me the price first.',
    picture: fox,
    alt: 'A red fox curled up asleep in the snow',
  },
  {
    title: 'Turn a picture into a video',
    prompt: 'Make a 10-second video from my newest Magic Booklet picture: a slow drift forward, a little wind and natural sound. Tell me the price first.',
    picture: balloons,
    alt: 'Hot air balloons over misty green hills at dawn',
  },
  {
    title: 'Stage a shot in 3D',
    prompt: 'Stage a shot in 3D on Magic Booklet: a woman walks down a city street to a waiting friend as a car drives past. Give me the link to watch it move.',
    picture: shotIn3d,
    alt: 'A street staged in 3D: two stand-in figures, their marks on the ground and a passing car',
  },
  {
    title: 'Make an ad',
    prompt: 'Plan a 10-second UGC ad for my ramen shop on Magic Booklet: a hook, one close-up and an invitation to visit. Tell me the price before you make anything.',
    picture: ramen,
    alt: 'A bowl of ramen with chili oil and two soft eggs',
  },
  {
    title: 'Post what you made',
    prompt: 'Post my newest Magic Booklet creation. Suggest a title, and ask me who can see it before you post.',
    picture: astronaut,
    alt: 'An astronaut feeds pigeons on a park bench in autumn',
  },
  {
    title: 'Share a prompt or a skill',
    prompt: 'Share one of my prompts as a text post on Magic Booklet, with the prompt attached as a card. Ask me for it first, and show me the words before you post.',
    picture: bookshop,
    alt: 'A small bookshop glowing on a rainy night',
  },
] as const;

export default function PromptCards() {
  return (
    <section className="space-y-6">
      <SectionHeader
        title="Make anything, just ask"
        description="Six prompts to start with. Send one as it is, or change the words to yours."
      />
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PROMPTS.map(({ title, prompt, picture, alt }) => (
          <Surface as="li" key={title} variant="card" padding="none" className="flex flex-col overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              {...pictureProps(picture)}
              alt={alt}
              loading="lazy"
              decoding="async"
              className="aspect-[4/3] w-full object-cover"
            />
            <div className="flex flex-1 flex-col gap-4 p-4">
              <div className="space-y-2">
                <Text as="h3" variant="cardTitle">{title}</Text>
                <Text variant="bodySm">{prompt}</Text>
              </div>
              <div className="mt-auto"><PromptActions prompt={prompt} title={title} /></div>
            </div>
          </Surface>
        ))}
      </ul>
      <Text variant="bodySm" className="max-w-3xl">
        Your agent can also follow a run until it is ready and look through what you have already made. Every picture on
        this page was made on Magic Booklet.
      </Text>
    </section>
  );
}
