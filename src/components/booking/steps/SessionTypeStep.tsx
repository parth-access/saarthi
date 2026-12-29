import * as React from "react"
import { ChevronLeft, User, HeartHandshake, Briefcase, Sparkles, MessageCircle, Check } from "lucide-react"
import { Button } from "../../ui/Button"
import { cn } from "../../../lib/utils"
import { SESSION_OFFERS, sessionTitle, type SessionType } from "@/shared/booking/sessionOffers"
import { sessionPriceDisplayFor } from "../bookingUi"

interface SessionTypeOption {
  type: SessionType;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SESSION_TYPE_OPTIONS: SessionTypeOption[] = [
  {
    type: "Discovery Call",
    description: "A short first conversation to ask questions before choosing a session. The 15-minute call is free once per person.",
    icon: MessageCircle,
  },
  {
    type: "Individual",
    description: "One-on-one personalized therapy for personal growth and emotional wellbeing.",
    icon: User,
  },
  {
    type: "Teen",
    description: "Tailored mental health support and emotional guidance for adolescents (13–19).",
    icon: Sparkles,
  },
  {
    type: "Career",
    description: "Clarity and direction for your professional journey and career transitions.",
    icon: Briefcase,
  },
  {
    type: "Relationship",
    description: "Building healthy connections and navigating relationship challenges.",
    icon: HeartHandshake,
  },
]

interface Props {
  selected: SessionType | "";
  selectedMinutes: number;
  onSelect: (type: SessionType, minutes: number) => void;
  onBack: () => void;
  /** The chosen therapist, whose own Individual price applies if they have one. */
  therapist?: { sessionPrice?: unknown };
}

export const SessionTypeStep = ({ selected, selectedMinutes, onSelect, onBack, therapist }: Props) => (
  <div className="space-y-8">
    <div className="text-center">
      <h3 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-primary">Session Type</h3>
      <p className="mt-2 text-sm text-muted-foreground">What kind of support are you looking for?</p>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      {SESSION_TYPE_OPTIONS.map(({ type, description, icon: Icon }) => {
        const isSelected = selected === type
        return (
          <div
            key={type}
            className={cn(
              "flex flex-col gap-4 rounded-[2rem] border-2 p-6 transition-colors duration-200",
              type === "Discovery Call" && "sm:col-span-2",
              isSelected ? "border-primary bg-primary/5" : "border-muted/30 bg-white"
            )}
          >
            <div className="flex items-start gap-3">
              <div className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl",
                isSelected ? "bg-primary text-white" : "bg-primary/5 text-primary"
              )}>
                <Icon className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h4 className="font-sans text-base font-semibold text-primary">{sessionTitle(type)}</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
              </div>
            </div>
            <div className="mt-auto flex flex-wrap gap-3">
              {SESSION_OFFERS.filter((offer) => offer.type === type).map(({ minutes }) => {
                const isChosen = isSelected && selectedMinutes === minutes
                const price = sessionPriceDisplayFor(therapist, type, minutes)
                return (
                  <button
                    key={minutes}
                    type="button"
                    onClick={() => onSelect(type, minutes)}
                    aria-pressed={isChosen}
                    aria-label={`${sessionTitle(type)}, ${minutes} minutes, ${price}`}
                    className={cn(
                      "flex min-h-12 flex-1 items-center justify-between gap-3 whitespace-nowrap rounded-full border px-5 text-sm transition-colors duration-200",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
                      isChosen
                        ? "border-primary bg-primary text-white"
                        : "border-primary/20 bg-white text-primary hover:border-primary hover:bg-primary/5"
                    )}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {isChosen && <Check className="h-4 w-4" />}
                      {minutes} min
                    </span>
                    <span className="font-semibold tabular-nums">{price}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
    <div className="flex pt-4">
      <Button variant="ghost" className="rounded-full hover:bg-primary/5" onClick={onBack}>
        <ChevronLeft className="mr-2 h-4 w-4" /> Go Back
      </Button>
    </div>
  </div>
)
