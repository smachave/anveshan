from __future__ import annotations

from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

ShortText = Annotated[str, Field(max_length=300)]
QuestionText = Annotated[str, Field(max_length=300)]
KeyPointText = Annotated[str, Field(max_length=1000)]


class SourceRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ref: str = Field(
        max_length=1000, description="Document filename/title or web URL"
    )
    quote: Optional[str] = Field(
        default=None,
        max_length=2000,
        description="Short supporting quote (optional)",
    )


class ChildBranch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: ShortText = Field(description="Branch title")
    hook: str = Field(max_length=1000, description="One-line teaser")
    suggested_questions: list[QuestionText] = Field(
        max_length=4, description="Suggested follow-up questions"
    )
    source_refs: list[SourceRef] = Field(
        max_length=5, description="Supporting sources"
    )


class RootInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: ShortText = Field(description="Root title")
    overview: str = Field(max_length=4000, description="Root overview")


# Backwards-compatible alias used by earlier code/tests.
Root = RootInfo


class MapPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["initial", "expand"] = Field(description="Patch action")
    target_node_id: Optional[str] = Field(
        max_length=100,
        description="Target node ID for expand, null for initial",
    )
    root: Optional[RootInfo] = Field(
        description="Root node for initial, null for expand"
    )
    target_explanation: Optional[str] = Field(
        max_length=8000,
        description="Explanation for expand, null for initial",
    )
    target_summary: Optional[str] = Field(
        default=None,
        max_length=1200,
        description="Short plain-text summary for expand, null for initial",
    )
    key_points: list[KeyPointText] = Field(
        max_length=5, description="Key points"
    )
    children: list[ChildBranch] = Field(
        max_length=6, description="Direct children only"
    )
    suggested_questions: list[QuestionText] = Field(
        max_length=4, description="Suggested questions"
    )
