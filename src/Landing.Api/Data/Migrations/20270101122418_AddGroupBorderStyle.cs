using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Landing.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddGroupBorderStyle : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "border_style",
                table: "groups",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "none");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "border_style",
                table: "groups");
        }
    }
}
