use super::{ExportContext, Exporter};
use crate::compose::types::{Block, BlockType, Page};
use crate::error::AppResult;
use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use maud::{html, DOCTYPE};
use std::path::Path;

pub struct HtmlExporter;

async fn image_data_uri(app_data_dir: &Path, relative: &str) -> AppResult<Option<String>> {
    if relative.is_empty() {
        return Ok(None);
    }
    let bytes = tokio::fs::read(app_data_dir.join(relative)).await?;
    Ok(Some(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes)
    )))
}

/// 把页面序列化为内嵌图片的完整 HTML 文档。
pub async fn render(page: &Page, blocks: &[Block], ctx: &ExportContext) -> AppResult<String> {
    let mut images = Vec::with_capacity(blocks.len());
    for block in blocks {
        if block.kind == BlockType::Image {
            images.push(image_data_uri(&ctx.app_data_dir, block.image_path.as_deref().unwrap_or("")).await?);
        } else {
            images.push(None);
        }
    }

    let title = &page.title;
    let markup = html! {
        (DOCTYPE);
        html lang="zh-CN" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { (title) };
                style { (include_str!("templates/export.css")) }
            }
            body {
                main class="page" {
                    h1 { (title) };
                    @for (block, image) in blocks.iter().zip(images.iter()) {
                        @match block.kind {
                            BlockType::Text => p class="block text" {
                                (block.content_text.as_deref().unwrap_or(""))
                            },
                            BlockType::Image => @if let Some(src) = image {
                                figure class="block image" {
                                    img src=(src) alt="剪贴板图片";
                                }
                            },
                            BlockType::Divider => hr class="block divider";
                        }
                    }
                }
            }
        }
    };
    Ok(markup.into_string())
}

#[async_trait]
impl Exporter for HtmlExporter {
    fn name(&self) -> &'static str {
        "html"
    }

    async fn export(
        &self,
        page: &Page,
        blocks: &[Block],
        output: &Path,
        ctx: &ExportContext,
    ) -> AppResult<()> {
        if let Some(parent) = output.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(output, render(page, blocks, ctx).await?).await?;
        Ok(())
    }
}
