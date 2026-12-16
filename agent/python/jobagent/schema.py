"""Structured output the model must return. Validated by the SDK with Pydantic."""
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class Match(BaseModel):
    requirement: str = Field(description="Requirement as written in the post")
    evidence: str = Field(description="What in the profile proves it")
    source: str = Field(description="Role key the evidence comes from, or 'skills'")


class Gap(BaseModel):
    requirement: str
    mandatory: bool = Field(description="True if the post lists it as a must-have")
    note: str = Field(description="Plain explanation of what is missing")


class Item(BaseModel):
    name: str
    detail: str


class RoleBullets(BaseModel):
    role: str = Field(description="Role key from the profile")
    bullets: List[str] = Field(description="Reworded from that role only, most relevant first")


class Letter(BaseModel):
    language: Literal["en", "es"]
    company: str
    role: str
    paragraphs: List[str]
    gaps_paragraph: int = Field(description="Index of the paragraph that names the gaps, or -1 if there are none")


class Draft(BaseModel):
    headline: str
    summary: List[str] = Field(description="1-2 sentences")
    competencies: List[Item] = Field(description="3-5 items")
    bullets: List[RoleBullets]
    skills: List[Item] = Field(description="Skill categories, only skills from the profile")
    letter: Letter


class FitAnalysis(BaseModel):
    company: str
    role: str
    location: str = Field(description="Work model and location as the post states them")
    salary: str = Field(description="Salary if published, else empty")
    fit: Literal["yes", "partial", "no"]
    reason: str = Field(description="1-2 sentences, names what is missing")
    hard_filters_failed: List[str]
    matches: List[Match]
    gaps: List[Gap]
    draft: Optional[Draft] = Field(description="Null when fit is 'no'")

