import React from "react";
import { Composition } from "remotion";
import { SparrowXReel, TOTAL_DURATION_FRAMES } from "./SparrowXReel";
import {
  SparrowXInfraReel,
  INFRA_REEL_TOTAL_FRAMES,
  defaultSparrowXInfraReelProps,
  sparrowXInfraReelSchema,
} from "./SparrowXInfraReel";
import { defaultSparrowXReelProps, sparrowXReelSchema } from "./schema";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="SparrowXReel"
        component={SparrowXReel}
        durationInFrames={TOTAL_DURATION_FRAMES}
        fps={60}
        width={1080}
        height={1920}
        schema={sparrowXReelSchema}
        defaultProps={defaultSparrowXReelProps}
      />
      <Composition
        id="SparrowXReelLight"
        component={SparrowXReel}
        durationInFrames={TOTAL_DURATION_FRAMES}
        fps={60}
        width={1080}
        height={1920}
        schema={sparrowXReelSchema}
        defaultProps={{
          ...defaultSparrowXReelProps,
          darkMode: false,
        }}
      />
      <Composition
        id="SparrowXInfraReel"
        component={SparrowXInfraReel}
        durationInFrames={INFRA_REEL_TOTAL_FRAMES}
        fps={60}
        width={1080}
        height={1920}
        schema={sparrowXInfraReelSchema}
        defaultProps={defaultSparrowXInfraReelProps}
      />
    </>
  );
};
